"use client";

// What the reader can do about somebody else, on their profile and in their drawer: follow
// them, ring for them, write to them, send them money.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { practiceOn } from "@/components/token/phone/practice";
import { toggleSampleFollow, useSampleFollows } from "@/components/token/phone/sampleFollows";
import { toast } from "@/lib/ui/toast";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import type { LiveAt } from "@/lib/streams/livePeople";
import { noteFollow, setBell, setFollow, useFollowNotes } from "./follow";
import type { NotifyOn, PersonHead } from "./types";
import { useSubscription } from "./useSubscription";

/** Following one of the Demo switch's cast is kept for the visit and sent nowhere, as in every list
 *  they stand in (token/phone/sampleFollows). */
export function useVisitor(person: PersonHead, isOwner: boolean, open: (send: "send") => void) {
  const router = useRouter();
  const { openRoom } = useLiveRoom();
  const samples = useSampleFollows();
  const notes = useFollowNotes();
  const was = person.viewerFollows;
  const following = person.sample ? samples(person.username) : (notes(person.username) ?? was);
  const followers = person.followersCount + (following === was ? 0 : following ? 1 : -1);
  const [notifyOn, setNotifyOn] = useState<NotifyOn>(person.notifyOn);
  const [walletOn, setWalletOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const subscription = useSubscription(isOwner ? null : person.username);

  const follow = async (on: boolean) => {
    if (busy) return;
    if (person.sample) return toggleSampleFollow(person.username);
    setBusy(true);
    noteFollow(person.username, on);
    const no = await setFollow(person.username, on);
    setBusy(false);
    if (no) {
      noteFollow(person.username, !on);
      toast(no);
    } else if (!on) {
      setNotifyOn("NONE");
      setWalletOn(false);
    }
  };
  const bell = async (on: boolean) => {
    const was = notifyOn;
    const to: NotifyOn = on ? "POSTS_AND_REPLIES" : "NONE";
    setNotifyOn(to);
    const no = person.sample ? null : await setBell(person.username, to);
    if (!no) return;
    setNotifyOn(was);
    toast(no);
  };
  /** Their trades ring it too. Nothing sends that yet, so it is drawn on a
   *  practice run alone: it needs a place on the follow, and the trades'
   *  own notification. */
  const bellWallet = practiceOn() ? setWalletOn : undefined;
  const message = async () => {
    if (busy) return;
    if (practiceOn()) return router.push("/messages");
    setBusy(true);
    const id = await fetch("/api/conversations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: person.id }) }).then(
      async (r) => (r.ok ? ((await r.json()) as { conversation?: { id?: string } }).conversation?.id : undefined),
      () => undefined
    );
    if (id) return router.push(`/messages/${id}`);
    setBusy(false);
    toast(`Couldn't start a conversation with @${person.username}. Try again.`);
  };
  // A sample person has no wallet, and on a practice run nothing leaves.
  const wallet = person.walletAddress ?? (practiceOn() ? "practice" : null);
  const send = () => {
    if (wallet) return open("send");
    toast(`@${person.username} has no wallet on their profile.`);
  };
  /** Into the live room they are in. */
  const join = ({ room }: LiveAt) =>
    openRoom(room.id, {
      meta: {
        title: room.title,
        hostName: room.creator.displayName ?? room.creator.username,
        hostUsername: room.creator.username,
        hostUserId: room.creator.id,
        hostAvatarUrl: room.creator.avatarUrl,
        backgroundUrl: room.backgroundUrl,
      },
    });
  return { following, followers, posts: notifyOn !== "NONE", walletOn, busy, subscription, wallet, follow, bell, bellWallet, message, send, join };
}
