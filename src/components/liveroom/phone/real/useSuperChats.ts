"use client";

// A real room's Super Chats: who has sent one, the reader's own on its way (superChatPay.ts), and
// for a host who asked for it each of them read out as it comes (the desktop's voice, lib/sounds).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { walletMoved } from "@/components/token/phone/walletMoved";
import { onBroadcast } from "@/lib/realtime/sharedBroadcast";
import { USDC_MINT_ADDRESS, getConnection } from "@/lib/solanaConfig";
import { readWindowSigner } from "@/lib/solana/useSigma";
import { cancelAllSpeech, speakSuperChat } from "@/lib/sounds";
import type { RoomPerson } from "@/lib/streams/followedRooms";
import { toast } from "@/lib/ui/toast";
import type { PaidLine } from "../roomDesk";
import { send } from "./ask";
import { becameOf, keepPayment, keptPayment, pay, tell, wordsOf, type Payment, type Till } from "./superChatPay";

const TOGETHER_MS = 250;
const NONE: readonly PaidLine[] = [];

interface Row {
  id: string;
  amountUsd: number;
  message: string;
  paidAt: string | null;
  createdAt: string;
  sender: { username: string; avatarUrl: string | null } | null;
}
const lineOf = ({ id, amountUsd, message, paidAt, createdAt, sender }: Row): PaidLine[] =>
  sender ? [{ id, username: sender.username, avatarUrl: sender.avatarUrl, usd: amountUsd, words: wordsOf(message), at: Date.parse(paidAt ?? createdAt) || 0 }] : [];

export function useSuperChats({ id, me, enabled, aloud }: { id: string; me: RoomPerson | null; /** The room has them, and the reader is in it. */ enabled: boolean; aloud: boolean }): {
  paid: readonly PaidLine[];
  /** One of the reader's is on its way. */
  paying: boolean;
  /** Its host has a wallet to be paid into. */
  payable: boolean;
  superChat: (usd: number, words: string) => Promise<boolean>;
} {
  const [{ rows, payable }, setNow] = useState<{ rows: readonly PaidLine[] | null; payable: boolean }>({ rows: null, payable: false });
  const read = useCallback(async () => {
    try {
      const res = await fetch(`/api/streams/${id}/super-chats`, { cache: "no-store" });
      if (!res.ok) return;
      const { superChats = [], hostPayoutConfigured } = (await res.json()) as { superChats?: Row[]; hostPayoutConfigured?: boolean };
      setNow({ rows: superChats.flatMap(lineOf).sort((a, b) => a.at - b.at), payable: hostPayoutConfigured === true });
    } catch {
      // Offline for a moment: what is known stands.
    }
  }, [id]);
  useEffect(() => {
    if (!enabled) return;
    void read();
    let timer = 0;
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void read(), TOGETHER_MS);
    };
    const off = onBroadcast(`super_chats:${id}`, ["new"], soon, { onSubscribed: soon });
    const seen = () => {
      if (document.visibilityState === "visible") soon();
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      window.clearTimeout(timer);
      off();
      document.removeEventListener("visibilitychange", seen);
    };
  }, [id, enabled, read]);

  // ── The reader's own ──
  const [paying, setPaying] = useState(false);
  /** Sent, and not in what the server has read yet. */
  const [own, setOwn] = useState<readonly PaidLine[]>(NONE);
  const till = useMemo<Till>(() => ({ room: id, post: (path, body) => send("POST", path, body), connection: getConnection(), mint: USDC_MINT_ADDRESS, keep: (payment) => keepPayment(id, payment) }), [id]);
  const told = useCallback(
    async (payment: Payment) => {
      if (await tell(till, payment)) await read();
    },
    [till, read]
  );
  // One whose page was closed on it is finished first.
  useEffect(() => {
    const kept = keptPayment(id);
    if (!kept) return;
    let here = true;
    setPaying(true);
    void becameOf(till, kept, () => here).then((end) => {
      if (!here && end === null) return;
      setPaying(false);
      if (end === null) return;
      if (end === "sent") return told(kept);
      keepPayment(id, null);
      toast("Your last Super Chat wasn't sent. Nothing was charged");
    });
    return () => {
      here = false;
    };
  }, [id, till, told]);

  const busy = useRef(false);
  const superChat = async (usd: number, words: string): Promise<boolean> => {
    if (busy.current || paying || !me) return false;
    const signer = readWindowSigner();
    if (!signer) {
      toast("Your Sigma wallet is still being set up. Try again in a moment");
      return false;
    }
    busy.current = true;
    setPaying(true);
    try {
      const end = await pay(till, { address: signer.address, sign: (tx) => signer.signTransaction(tx) }, usd, words);
      if (!end.sent) {
        toast(end.words);
        return false;
      }
      setOwn((all) => [...all, { id: end.payment.id, username: me.username, avatarUrl: me.avatarUrl, usd, words: words.trim(), at: Date.now() }]);
      walletMoved();
      void told(end.payment);
      return true;
    } finally {
      busy.current = false;
      setPaying(false);
    }
  };

  // ── Read out: the last one, as in the desktop's room, where a new one takes the word from the
  //    one before it ──
  useEffect(() => (aloud ? cancelAllSpeech : undefined), [aloud]);
  const heard = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!rows) return;
    // Those from before the host came in, or from while this was off, are not read out later.
    const before = heard.current;
    heard.current = new Set(rows.map((line) => line.id));
    const last = before ? rows.filter((line) => !before.has(line.id)).at(-1) : undefined;
    if (aloud && last) speakSuperChat({ amountUsd: last.usd, username: last.username, message: last.words });
  }, [rows, aloud]);

  const paid = useMemo(() => {
    const known = rows ?? NONE;
    const ids = new Set(known.map((line) => line.id));
    const mine = own.filter((line) => !ids.has(line.id));
    return mine.length > 0 ? [...known, ...mine] : known;
  }, [rows, own]);
  return { paid, paying, payable, superChat };
}
