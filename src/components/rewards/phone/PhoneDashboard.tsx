"use client";

// The dashboard on a phone: the Rewards page, and the pages behind it.
//
// Founder, 2026-12-25: "This page/ reference screenshot is going to substitute
// for our dashboard. But there is other information in our dashboard that are
// sensitive that we really need because we are a launchpad on top of
// everything so up in the top right, to the left of the symbol that's
// currently there you can put pages 234 if needed in the same style of symbol
// that's there and add in all the necessary info that doesn't fit with page
// one."
//
//   1   Rewards     what they have earned, and claiming it ("The creator
//                   rewards needs to be the first page on the dashboard")
//   2   Launches    the tokens they launched
//   3   Controls    what each launch's contracts can be told to do
//   4   Audience    subscribers, lists, and the tools of a creator
//
// ⚠️ OWNER-ONLY, all four. Everything on them is the signed-in person's own:
// their money, their launches' settings, their lists. The page that mounts
// this takes no owner from the address, and none may be added.
//
// It covers the screen (the token page does too): its own back arrow and page
// buttons stand where the app's top bar was. A page is part of the address
// (?page=2), so the phone's own back gesture steps back through them.

import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { ChevronLeft, Gift, Rocket, Share, SlidersHorizontal, Users } from "lucide-react";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import type { BadgeReferralRow } from "@/components/referrals/ReferralsScreen";
import { shareLink } from "@/components/token/phone/shareLink";
import type { DashboardData } from "@/lib/dashboard/types";
import { cn } from "@/lib/utils";
import { AudiencePage } from "./AudiencePage";
import { ControlsPage } from "./ControlsPage";
import { LaunchesPage } from "./LaunchesPage";
import { phoneSample } from "./launch";
import { RewardsPage } from "./RewardsPage";
import s from "./rewards.module.css";
import { useRewards } from "./useRewards";

const CreatorVaults = dynamic(() => import("./CreatorVaults").then((m) => m.CreatorVaults), { ssr: false });

type Page = 1 | 2 | 3 | 4;
const PAGES: readonly { page: Page; name: string; mark: ReactNode }[] = [
  { page: 1, name: "Rewards", mark: <Gift size={17} strokeWidth={2.1} /> },
  { page: 2, name: "Launches", mark: <Rocket size={17} strokeWidth={2.1} /> },
  { page: 3, name: "Controls", mark: <SlidersHorizontal size={17} strokeWidth={2.1} /> },
  { page: 4, name: "Audience", mark: <Users size={17} strokeWidth={2.1} /> },
];

const pageOf = (v: string | null): Page => (v === "2" ? 2 : v === "3" ? 3 : v === "4" ? 4 : 1);

export interface PhoneDashboardProps {
  handle: string;
  creator: DashboardData;
  plans: readonly BadgeReferralRow[];
  /** The founder's own tools, drawn on the server for the founder alone; null
   *  for everybody else, who are never sent them. */
  founderTools: ReactNode;
}

export function PhoneDashboard({ handle, creator: given, plans, founderTools }: PhoneDashboardProps) {
  const creator = useMemo(() => (given.demo ? { ...given, launches: given.launches.map(phoneSample) } : given), [given]);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const page = pageOf(params.get("page"));
  const mint = params.get("mint");
  const rewards = useRewards(handle, creator.launches.length > 0);
  const scroller = useRef<HTMLDivElement>(null);
  // How many steps into these pages the phone's history has gone. Leaving page
  // one, and opening a launch from the list, add one, so that the back gesture
  // and the arrow both return the same way; the buttons at the top swap one
  // page for another.
  const steps = useRef(0);
  useEffect(() => {
    const onBack = () => {
      const at = pageOf(new URLSearchParams(window.location.search).get("page"));
      steps.current = at === 1 ? 0 : Math.max(0, steps.current - 1);
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);

  const open = useCallback(
    (next: Page, launch?: string) => {
      // Page one is where these pages were opened from: back to it, not a
      // second one on top.
      if (next === 1) {
        if (steps.current > 0) window.history.go(-steps.current);
        else window.history.replaceState(null, "", pathname);
        return;
      }
      const url = `${pathname}?page=${next}${launch ? `&mint=${encodeURIComponent(launch)}` : ""}`;
      if (page === 1 || (page === 2 && launch)) {
        steps.current += 1;
        window.history.pushState(null, "", url);
      } else {
        window.history.replaceState(null, "", url);
      }
    },
    [page, pathname]
  );

  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [page]);

  const back = () => {
    if (steps.current > 0) window.history.back();
    else if (page !== 1) window.history.replaceState(null, "", pathname);
    else if (window.history.length > 1) router.back();
    else router.push("/feed");
  };

  const link = rewards.answer?.link ?? null;
  // The address of the app the reader is in, with the code that never changes.
  const invite = link ? () => void shareLink("Join me on Sigma", `/signup?ref=${encodeURIComponent(link.code)}`) : null;

  return (
    <div className={s.root}>
      <PhoneGround />
      <header className={s.top}>
        <button type="button" className={s.round} aria-label="Back" onClick={back}>
          <ChevronLeft size={21} strokeWidth={2.4} />
        </button>
        <nav className={s.tools} aria-label="Dashboard pages">
          {PAGES.map((p) => (
            <button
              key={p.page}
              type="button"
              className={cn(s.round, page === p.page && s.roundOn)}
              aria-label={p.name}
              aria-current={page === p.page ? "page" : undefined}
              onClick={() => (page === p.page ? scroller.current?.scrollTo({ top: 0, behavior: "smooth" }) : open(p.page))}
            >
              {p.mark}
            </button>
          ))}
          <button type="button" className={s.round} aria-label="Share your link" disabled={!invite} onClick={() => invite?.()}>
            <Share size={17} strokeWidth={2.1} />
          </button>
        </nav>
      </header>
      <div className={s.scroll} ref={scroller}>
        {page === 1 ? <RewardsPage handle={handle} rewards={rewards} plans={plans} onInvite={invite} onSubscription={() => open(4)} /> : null}
        {page === 2 ? <LaunchesPage creator={creator} onManage={(m) => open(3, m)} /> : null}
        {page === 3 ? <ControlsPage creator={creator} mint={mint} onPick={(m) => open(3, m)} /> : null}
        {page === 4 ? <AudiencePage creator={creator} founderTools={founderTools} /> : null}
      </div>
      {rewards.readsVaults ? <CreatorVaults launches={creator.launches} turn={rewards.turn} onRead={rewards.onVaults} /> : null}
    </div>
  );
}
