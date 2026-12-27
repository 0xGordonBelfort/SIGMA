"use client";

// The profile page on a phone.
//
// Founder, 2026-12-25, with eleven screenshots of the page they want: "I'm gna
// give you a ton of new screenshots to re construct complete the profile page
// with." And of the advertisement in its middle: "I want to put our trending
// [carousel] there like the one we have on the front page of the dex screen ...
// Don't move it replicate it."
//
// The desktop's profile is its own page (app/(app)/profile/[username]); both are
// handed the same person.
//
// ⚠️ WHOSE MONEY. The balance, the cash card and Reach are the reader's own and
// are drawn on their own profile alone. Of anybody else a profile shows what is
// public: what their wallets hold on the chain, and what they posted (founder,
// 2026-10-09).

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { TrendingBanners } from "@/components/feed/home/TrendingBanners";
import { Door, warmDoor } from "@/components/post/phone/door";
import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import { practiceOn } from "@/components/token/phone/practice";
import { shareLink } from "@/components/token/phone/shareLink";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import type { LiveAt } from "@/lib/streams/livePeople";
import { useLiveAt } from "@/lib/streams/useLiveAt";
import { toast } from "@/lib/ui/toast";
import { AddCash } from "./AddCash";
import { heldUsd, type Held } from "./book";
import { CashCard } from "./CashCard";
import { cardOf } from "./chartOf";
import type { XReturn } from "./ConnectApps";
import { EditProfile } from "./EditProfile";
import { setBell, setFollow } from "./follow";
import { HistoryDrawer } from "./HistoryDrawer";
import { MoreCash, warmSend } from "./MoreCash";
import { People } from "./People";
import { PhoneTabs, type PhoneTabsProps } from "./PhoneTabs";
import { ProfileTop } from "./ProfileTop";
import s from "./profile.module.css";
import { Reach, SampleReach } from "./Reach";
import { sampleReach, type ReachRange } from "./reachMath";
import type { NotifyOn, ProfilePerson } from "./types";
import { useBook } from "./useLists";
import { useOwnWorth } from "./useOwnWorth";
import { useSubscription } from "./useSubscription";
import { BellDrawer, VisitorMore } from "./VisitorMore";
import { Worth } from "./Worth";
import { sampleLines } from "./worthMath";

const CreatorSubscribeModal = dynamic(() => import("@/components/profile/CreatorSubscribeModal").then((m) => m.CreatorSubscribeModal), { ssr: false });

export interface PhoneProfileProps extends PhoneTabsProps {
  /** The reader finished the profile steps (EditProfileModal). */
  onboardedByFlag?: boolean;
  /** On somebody else's page, with the Demo switch on: the reader's own sample
   *  cash, which is what they send from. */
  viewerCashUsd?: number | null;
  /** One of the hundred with the most diamonds. */
  topHundred: boolean;
}

/** What is open over the page. */
type Drawer = "add" | "more" | "history" | "edit" | "menu" | "bell" | "send" | "subscription" | "followers" | "following";

function OwnMoney({ onAdd, onMore }: { onAdd: () => void; onMore: () => void }) {
  const { totalUsd, cashUsd, lines } = useOwnWorth();
  return (
    <>
      <Worth usd={totalUsd} lines={lines} own />
      <CashCard usd={cashUsd} onAdd={onAdd} onMore={onMore} />
    </>
  );
}

/** The homepage's carousel, a second one of it. It starts on the phone: the
 *  server has other prices than the phone's list, and the two would not agree
 *  on its first card. Its place is kept. */
function Carousel() {
  const [up, setUp] = useState(false);
  useEffect(() => setUp(true), []);
  return <div className={s.banner}>{up ? <TrendingBanners /> : <div className={s.bannerSpot} />}</div>;
}

/** Reach is a page of its own, and part of the address: the phone's back
 *  gesture leaves it as its arrow does. */
function useReachPage(isOwner: boolean) {
  const open = useSearchParams().get("page") === "reach" && isOwner;
  const pushed = useRef(false);
  const show = useCallback(() => {
    pushed.current = true;
    window.history.pushState(null, "", `${window.location.pathname}?page=reach`);
  }, []);
  const hide = useCallback(() => {
    if (pushed.current) window.history.back();
    else window.history.replaceState(null, "", window.location.pathname);
    pushed.current = false;
  }, []);
  return { open, show, hide };
}

/** Back from X's own page (./ConnectApps sends the reader there): the apps are
 *  open again, with what X said. It is said once: the address is cleaned. */
function useXReturn(isOwner: boolean): { x: XReturn | null } | null {
  const asked = useSearchParams();
  const [back] = useState(() => {
    if (!isOwner || asked.get("page") !== "apps") return null;
    const code = asked.get("x");
    return { x: code ? { code, reason: asked.get("x_reason") } : null };
  });
  useEffect(() => {
    if (back) window.history.replaceState(null, "", window.location.pathname);
  }, [back]);
  return back;
}

/** What the reader can do about somebody else. */
function useVisitor(person: ProfilePerson, isOwner: boolean, open: (d: Drawer) => void) {
  const router = useRouter();
  const [following, setFollowing] = useState(person.viewerFollows);
  const [followers, setFollowers] = useState(person.followersCount);
  const [notifyOn, setNotifyOn] = useState<NotifyOn>(person.notifyOn);
  const [walletOn, setWalletOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const subscription = useSubscription(isOwner ? null : person.username);

  const follow = async (on: boolean) => {
    if (busy) return;
    const mark = (now: boolean) => {
      setFollowing(now);
      setFollowers((n) => n + (now ? 1 : -1));
    };
    setBusy(true);
    mark(on);
    const no = await setFollow(person.username, on);
    setBusy(false);
    if (no) {
      mark(!on);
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
    const no = await setBell(person.username, to);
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
  return { following, followers, posts: notifyOn !== "NONE", walletOn, busy, subscription, wallet, follow, bell, bellWallet, message, send };
}

export function PhoneProfile(props: PhoneProfileProps) {
  const { isOwner } = props;
  const router = useRouter();
  const [opened] = useState(() => Date.now());
  const reach = useReachPage(isOwner);
  const xBack = useXReturn(isOwner);
  // What was saved here, until the page is read again.
  const [saved, setSaved] = useState<Partial<ProfilePerson>>({});
  const person = useMemo<ProfilePerson>(() => ({ ...props.person, ...saved }), [props.person, saved]);
  const [drawer, setDrawer] = useState<Drawer | null>(xBack ? "more" : null);
  const visitor = useVisitor(person, isOwner, setDrawer);
  const live = useLiveAt(person.id);
  const { openRoom } = useLiveRoom();
  const [door, setDoor] = useState<DoorAsk | null>(null);
  const shut = useCallback(() => setDrawer(null), []);
  useEffect(warmSend, []);
  const chart = useCallback((on: Held) => {
    setDrawer(null);
    warmDoor(on.assetClass === "PERP");
    setDoor(cardOf(on));
  }, []);
  // What is on record of them; with the Demo switch on, the samples stand in.
  const real = useBook(props.demo ? null : props.person.username);
  // What somebody else holds has a figure only when all of it is known, and there
  // is some.
  const theirs = !isOwner && real.data && !real.data.partial ? (heldUsd(real.data) ?? 0) : 0;
  const book = person.portfolio;
  const lines = useMemo(() => (book ? sampleLines(person.username, book, Math.max(0, opened - Date.parse(person.createdAt))) : null), [book, person.username, person.createdAt, opened]);
  const figuresOf = useCallback(
    (range: ReachRange) => sampleReach(person.username, range, person.followersCount, Date.parse(person.createdAt), opened),
    [person.username, person.followersCount, person.createdAt, opened]
  );
  const share = () => void shareLink(person.displayName ?? `@${person.username}`, `/profile/${person.username}`);
  const history = () => setDrawer("history");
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
  return (
    <div className={s.root}>
      <PhoneGround />
      {/* This box's width is measured (profile.module.css). No drawer goes in
          it: one would stand on the box instead of on the screen. */}
      <div className={s.fit}>
        <ProfileTop
          person={person}
          trading={person.trading ?? real.data?.trading ?? null}
          followers={visitor.followers}
          topHundred={props.topHundred}
          live={live}
          onPeople={setDrawer}
          owner={isOwner ? { onShare: share, onHistory: history, onEdit: () => setDrawer("edit"), onReach: reach.show } : undefined}
          visitor={
            isOwner
              ? undefined
              : {
                  onBack: () => router.back(),
                  onHistory: history,
                  onShare: share,
                  follows: visitor.following,
                  busy: visitor.busy,
                  onFollow: () => void visitor.follow(true),
                  onSend: visitor.send,
                  onBell: () => setDrawer("bell"),
                  rung: visitor.posts || visitor.walletOn,
                  onMore: () => setDrawer("menu"),
                  onRoom: live ? () => join(live) : undefined,
                }
          }
        />
        {book ? (
          <>
            <Worth usd={book.valueUsd} lines={lines} theirs={!isOwner} />
            {isOwner ? <CashCard usd={book.cashUsd} onAdd={() => setDrawer("add")} onMore={() => setDrawer("more")} /> : null}
          </>
        ) : isOwner ? (
          <OwnMoney onAdd={() => setDrawer("add")} onMore={() => setDrawer("more")} />
        ) : theirs >= 0.01 ? (
          <Worth usd={theirs} lines={null} label="Holdings" theirs />
        ) : null}
      </div>
      {/* On the reader's own page alone, as the references have it. */}
      {isOwner ? <Carousel /> : null}
      <PhoneTabs {...props} book={real} />
      {drawer === "add" ? <AddCash onToken={chart} onClose={shut} /> : null}
      {drawer === "more" ? <MoreCash cashUsd={book?.cashUsd ?? null} username={person.username} xHandle={person.xHandle} apps={xBack ?? undefined} onClose={shut} /> : null}
      {drawer === "history" ? <HistoryDrawer person={props.person} own={isOwner} demo={props.demo} book={real} onOpen={chart} onClose={shut} /> : null}
      {drawer === "edit" ? (
        <EditProfile
          person={person}
          onboardedByFlag={props.onboardedByFlag === true}
          onClose={shut}
          onSaved={(next) => {
            setSaved(next);
            shut();
          }}
        />
      ) : null}
      {drawer === "followers" || drawer === "following" ? (
        <People username={person.username} start={drawer} counts={{ followers: visitor.followers, following: person.followingCount }} viewerUserId={props.viewerUserId} onClose={shut} />
      ) : null}
      {drawer === "bell" ? (
        <BellDrawer
          username={person.username}
          posts={visitor.posts}
          wallet={visitor.walletOn}
          onPosts={(on) => void visitor.bell(on)}
          onWallet={visitor.bellWallet}
          onClose={shut}
        />
      ) : null}
      {drawer === "menu" ? (
        <VisitorMore
          username={person.username}
          following={visitor.following}
          subscription={visitor.subscription}
          onMessage={() => void visitor.message()}
          onSend={visitor.send}
          onSubscription={() => setDrawer("subscription")}
          onUnfollow={() => {
            shut();
            void visitor.follow(false);
          }}
          onClose={shut}
        />
      ) : null}
      {drawer === "send" && visitor.wallet ? (
        <MoreCash
          cashUsd={props.viewerCashUsd ?? null}
          username={person.username}
          xHandle={null}
          to={{ username: person.username, displayName: person.displayName, avatarUrl: person.avatarUrl, wallet: visitor.wallet }}
          onClose={shut}
        />
      ) : null}
      {drawer === "subscription" ? <CreatorSubscribeModal open username={person.username} displayName={person.displayName} avatarUrl={person.avatarUrl} onClose={shut} onChanged={visitor.subscription.reload} /> : null}
      {!reach.open ? null : props.demo ? <SampleReach figuresOf={figuresOf} onClose={reach.hide} /> : <Reach onClose={reach.hide} />}
      {door ? <Door.Component ask={door} onGone={() => setDoor(null)} /> : null}
    </div>
  );
}
