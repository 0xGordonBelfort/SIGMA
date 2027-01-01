"use client";

// What the phone's Go Live page holds, and what its slide does.
//
// It sends the desktop form's own request (../goLive) and opens the room the way every other
// door does (LiveRoomController), with the host's part in it. Nothing is asked after the slide
// (founder, 2026-12-29: one slide, no pop-ups): a room that starts now opens, and a planned one
// says so and the page closes.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useOptionalLiveRoom } from "@/components/liveroom/LiveRoomController";
import { send } from "@/components/liveroom/phone/real/ask";
import type { Said } from "@/components/rewards/phone/DrawerParts";
import { practiceOn } from "@/components/token/phone/practice";
import { useSigmaWallet } from "@/lib/privy/usePrivyWallet";
import { toast } from "@/lib/ui/toast";
import { bodyOf, isSolana, madeBy, opening, pinOf, refusal, slotWords, type Setup } from "./goLiveRules";

/** The signed-in reader, as the page was sent with them. */
export interface Host {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  /** The account's own. */
  wallets: readonly string[];
}

const SAID_MS = 1_600;
const pause = (ms: number) => new Promise<void>((go) => window.setTimeout(go, ms));

export function useGoLive(host: Host | null, leave: () => void) {
  const router = useRouter();
  const live = useOptionalLiveRoom();
  const { address } = useSigmaWallet();
  // Asked once the page is awake: the server cannot know of a practice run.
  const [practice, setPractice] = useState(false);
  useEffect(() => setPractice(practiceOn()), []);

  const [form, setForm] = useState<Setup>(opening);
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState(false);
  /** It went through: what stands in the slide's place for a moment. */
  const [done, setDone] = useState<string | null>(null);
  const set = useCallback((next: Partial<Setup>) => {
    setSaid(null);
    setForm((was) => ({ ...was, ...next }));
  }, []);

  // Opened from a coin's own page, whose Live Spaces it is for (?tagMint, tagHandle, tagTicker,
  // creatorWallet), as the desktop's form reads it.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const [mint, ticker] = [q.get("tagMint"), q.get("tagTicker")];
    if (!mint || !ticker || !q.get("tagHandle")) return;
    // Sigma's launches are on two networks, and their addresses tell which.
    const chain = isSolana(mint) ? "solana" : "robinhood";
    const kept = { ticker, name: ticker, imageUrl: null, chain, address: mint, launch: true, priceUsd: 0, change24h: 0, marketCapUsd: 0 };
    setForm((was) => ({
      ...was,
      title: was.title || `$${ticker} Live Space`,
      coin: { ticker, name: ticker, imageUrl: null, maker: q.get("creatorWallet"), token: { chain, address: mint }, page: { kept } },
    }));
  }, []);

  const mine = madeBy(form.coin, [...(host?.wallets ?? []), address]);

  const { later } = form;
  useEffect(() => {
    if (!done) return;
    // A planned room is the last this page has to do. "You're live" is a practice run's alone: a
    // real room has taken the page's place by then.
    const id = window.setTimeout(() => (later ? leave() : setDone(null)), SAID_MS);
    return () => window.clearTimeout(id);
  }, [done, later, leave]);

  const go = async () => {
    const { coin } = form;
    setSaid(null);
    setBusy(true);
    let room: string | undefined;
    if (practice) await pause(1_400);
    else {
      const made = await send<{ stream?: { id?: string } }>("POST", "/api/streams", bodyOf(form, mine));
      room = made.ok ? made.answer.stream?.id : undefined;
      if (!room) {
        setBusy(false);
        setSaid({ kind: "err", text: refusal(made.ok ? null : made.code, later) });
        return;
      }
      const pin = pinOf(coin);
      if (pin && !(await send("PUT", `/api/streams/${room}/pinned-state`, pin)).ok) toast(`${coin?.ticker} isn't linked. Link it from the room`);
    }
    if (later || !room) {
      setBusy(false);
      setDone(later ? `Scheduled for ${slotWords(form)}` : "You're live");
      return;
    }
    // It stays under way until the room has taken the page's place.
    if (!live) router.replace(`/streams/${room}`);
    else
      live.openRoom(room, {
        surface: "modal",
        meta: {
          title: form.title.trim(),
          hostName: host?.displayName ?? host?.username,
          hostUsername: host?.username,
          hostUserId: host?.id,
          hostAvatarUrl: host?.avatarUrl ?? null,
          backgroundUrl: form.picture,
          listenerCount: 0,
          viewerIsHost: true,
        },
      });
  };

  return { form, set, mine, practice, said, say: setSaid, busy, done, go };
}
