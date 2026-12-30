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

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { TrendingBanners } from "@/components/feed/home/TrendingBanners";
import { Door, warmDoor } from "@/components/post/phone/door";
import type { DoorAsk } from "@/components/post/phone/ThesisDoor";
import { shareLink } from "@/components/token/phone/shareLink";
import { useLiveAt } from "@/lib/streams/useLiveAt";
import { AddCash } from "./AddCash";
import { heldUsd, type Held } from "./book";
import { CashCard } from "./CashCard";
import { cardOf } from "./chartOf";
import type { XReturn } from "./ConnectApps";
import { EditProfile } from "./EditProfile";
import { HistoryDrawer } from "./HistoryDrawer";
import { MoreCash, warmSend } from "./MoreCash";
import { PhoneTabs, type PhoneTabsProps } from "./PhoneTabs";
import { ProfileTop } from "./ProfileTop";
import s from "./profile.module.css";
import { Reach, SampleReach } from "./Reach";
import { sampleReach, type ReachRange } from "./reachMath";
import type { ProfilePerson } from "./types";
import { useBook } from "./useLists";
import { useOwnWorth } from "./useOwnWorth";
import { useVisitor } from "./useVisitor";
import { VisitorDrawers, type VisitorDrawer } from "./VisitorDrawers";
import { Worth } from "./Worth";
import { sampleLines } from "./worthMath";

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
type Drawer = "add" | "more" | "history" | "edit" | VisitorDrawer;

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
                  cover: { onBack: () => router.back(), onHistory: history, onShare: share, onBell: () => setDrawer("bell"), rung: visitor.posts || visitor.walletOn },
                  follows: visitor.following,
                  busy: visitor.busy,
                  onFollow: () => void visitor.follow(true),
                  onSend: visitor.send,
                  onMore: () => setDrawer("menu"),
                  onRoom: live ? () => visitor.join(live) : undefined,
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
      <VisitorDrawers
        drawer={drawer}
        person={person}
        visitor={visitor}
        viewerUserId={props.viewerUserId}
        viewerCashUsd={props.viewerCashUsd ?? null}
        onSubscription={() => setDrawer("subscription")}
        onClose={shut}
      />
      {!reach.open ? null : props.demo ? <SampleReach figuresOf={figuresOf} onClose={reach.hide} /> : <Reach onClose={reach.hide} />}
      {door ? <Door.Component ask={door} onGone={() => setDoor(null)} /> : null}
    </div>
  );
}
