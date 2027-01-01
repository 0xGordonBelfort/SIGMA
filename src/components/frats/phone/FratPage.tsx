"use client";

// A frat's own page on a phone, in the look of somebody's profile (profile/phone/ProfileTop): its
// cover and its picture, what it is about, who founded it and who is in it, the token it is linked
// to and its payouts. A member goes into its room from here, and can leave.
//
// What it made has no place: nothing keeps that of a frat yet.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, Crown, Lock, MoreHorizontal } from "lucide-react";
import { TokenRow } from "@/components/feed/creators/TokenRow";
import type { BoardToken } from "@/components/feed/creators/useWorkspaceTokens";
import { PhoneGround } from "@/components/feed/home/PhoneGround";
import { JoinedMark } from "@/components/profile/phone/marks";
import f from "@/components/profile/phone/profile.module.css";
import { oneLine } from "@/components/profile/phone/worthMath";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { Avatar } from "@/components/ui/Avatar";
import { EmptyList } from "@/components/ui/EmptyList";
import type { FratVM } from "@/lib/frats/demo";
import type { SerializedFrat } from "@/lib/frats/serialize";
import { inter } from "@/lib/fonts/inter";
import { toast } from "@/lib/ui/toast";
import { cn } from "@/lib/utils";
import { useLinkedToken, type LinkedToken } from "../useLinkedToken";
import { ageWords, hasPage, mayEnter, mayLeave, nameOn, wornKnown } from "./frat";
import { FratMenu } from "./FratMenu";
import s from "./frats.module.css";
import { Members } from "./Members";
import { FratArt, MemberRow, PayoutsWords } from "./parts";
import { MY_FRATS } from "./place";
import { useFrat, type Me } from "./useFrat";

function Linked({ mint }: { mint: string }) {
  const router = useRouter();
  const { token, loading } = useLinkedToken(mint);
  // No launch has this address.
  if (!token && !loading) return null;
  return (
    <section className={s.part}>
      <h2>Linked token</h2>
      <div className={s.pane}>
        {token ? (
          <TokenRow token={boardRow(mint, token)} selected={false} onOpen={() => router.push(`/trade-view-v2/${encodeURIComponent(mint)}`)} />
        ) : (
          <div className={s.waits}>
            <WaitingRows rows={1} />
          </div>
        )}
      </div>
    </section>
  );
}

function boardRow(mint: string, { launch, ...token }: LinkedToken): BoardToken {
  return {
    key: mint,
    chain: launch.chain ?? (mint.startsWith("0x") ? "robinhood" : "solana"),
    chainLabel: "",
    tokenAddress: mint,
    symbol: token.ticker,
    name: token.name,
    imageUrl: token.imageUrl,
    dexUrl: null,
    priceUsd: launch.priceUsd,
    marketCapUsd: token.marketCapUsd,
    volume24hUsd: null,
    liquidityUsd: null,
    // Without a trade there is no move either.
    change24hPct: token.marketCapUsd === null ? null : launch.change24h,
    pairCreatedAt: null,
    sample: false,
  };
}

function Top({ frat, back, aside, enter, onMembers }: { frat: FratVM; back: () => void; aside: ReactNode; enter: string | null; onMembers: () => void }) {
  const founder = frat.members.find((m) => m.founder);
  const many = frat.members.length;
  const facts = `@${founder ? nameOn(founder) : ""}${ageWords(frat.ageDays)}`;
  return (
    <header className={cn(f.theirs, !frat.bannerUrl && f.bare)}>
      <div className={f.cover}>{frat.bannerUrl ? <Image src={frat.bannerUrl} alt="" fill sizes="430px" className="object-cover" priority /> : null}</div>
      <div className={f.rounds}>
        <button type="button" className={cn(f.round, f.first, s.reach)} aria-label="Back" onClick={back}>
          <ChevronLeft size={21} strokeWidth={2.6} aria-hidden="true" />
        </button>
        {aside}
      </div>
      <div className={f.edge}>
        <span className={f.face}>
          <FratArt frat={frat} size={60} />
        </span>
        {enter ? (
          <Link href={enter} className={cn(f.main, s.open)}>
            Open room
          </Link>
        ) : null}
      </div>
      <div className={f.who}>
        <h1 className={f.name}>
          <span className={f.nameWords}>{frat.name}</span>
          {frat.subscriberGated ? <Lock size={16} strokeWidth={2.4} className={s.lock} aria-label="Subscribers only" /> : null}
        </h1>
        {frat.tagline ? <p className={s.about}>{frat.tagline}</p> : null}
        <p className={f.counts} style={{ "--fit": 1 } as CSSProperties}>
          <button type="button" className={cn(f.count, f.mutual)} onClick={onMembers}>
            <span>
              <b>{many}</b> {many === 1 ? "Member" : "Members"}
            </span>
            <span className={s.faces} aria-hidden="true">
              {frat.members.slice(0, 5).map((m) => (
                <Avatar key={m.handle} src={m.avatarUrl} alt={nameOn(m)} size={22} className="!rounded-[6px]" />
              ))}
            </span>
          </button>
        </p>
        <ul className={f.facts} style={{ "--fit": oneLine(facts.length, 6.3, 60) } as CSSProperties}>
          {founder ? (
            <li>
              <Crown size={13} strokeWidth={2.4} color="#facc15" aria-hidden="true" />
              {hasPage(frat, founder) ? <Link href={`/profile/${encodeURIComponent(nameOn(founder))}`}>@{nameOn(founder)}</Link> : `@${nameOn(founder)}`}
            </li>
          ) : null}
          <li>
            <JoinedMark />
            {ageWords(frat.ageDays)}
          </li>
        </ul>
      </div>
    </header>
  );
}

export function FratPage({ id, start, me }: { id: string; start: SerializedFrat | null; me: Me | null }) {
  const router = useRouter();
  const the = useFrat(id, start, me);
  const { frat, role, reread } = the;
  const [drawer, setDrawer] = useState<"members" | "more" | null>(null);
  // A desktop's window as narrow as a phone is sent the members without what they wear. Once: the
  // server can be without that for a while.
  const asked = useRef(false);
  const bare = frat !== null && !wornKnown(frat);
  useEffect(() => {
    if (!bare || asked.current) return;
    asked.current = true;
    void reread();
  }, [bare, reread]);
  const shut = () => setDrawer(null);
  // Opened by its own link, there is no page before it.
  const back = () => (window.history.length > 1 ? router.back() : router.replace(MY_FRATS));
  return (
    <div className={cn(f.root, inter.variable, s.page)}>
      <PhoneGround />
      {/* This box's width is measured (profile.module.css): no drawer goes in it. */}
      <div className={f.fit}>
        {frat ? (
          <Top
            frat={frat}
            back={back}
            enter={mayEnter(role) ? `/sq/${encodeURIComponent(id)}` : null}
            onMembers={() => setDrawer("members")}
            aside={
              mayLeave(role) ? (
                <button type="button" className={cn(f.round, s.reach)} aria-label="More" aria-haspopup="dialog" onClick={() => setDrawer("more")}>
                  <MoreHorizontal size={19} strokeWidth={2.3} aria-hidden="true" />
                </button>
              ) : null
            }
          />
        ) : (
          <header className={cn(f.theirs, f.bare)}>
            <div className={f.cover} />
            <div className={f.rounds}>
              <button type="button" className={cn(f.round, f.first, s.reach)} aria-label="Back" onClick={back}>
                <ChevronLeft size={21} strokeWidth={2.6} aria-hidden="true" />
              </button>
            </div>
          </header>
        )}
      </div>
      {frat ? (
        <>
          {frat.linkedMint ? <Linked mint={frat.linkedMint} /> : null}
          {frat.payoutsEnabled ? (
            <section className={s.part}>
              <h2>Payouts</h2>
              <div className={cn(s.pane, s.paid)}>
                <PayoutsWords frat={frat} />
                <p>No payouts yet</p>
              </div>
            </section>
          ) : null}
          <section className={s.people}>
            <h2>Members</h2>
            {frat.members.map((m) => (
              <MemberRow key={m.handle} frat={frat} m={m} />
            ))}
          </section>
        </>
      ) : the.state === "reading" ? (
        <div className={s.part}>
          <WaitingRows rows={5} />
        </div>
      ) : the.state === "lost" ? (
        <ReadAgain onAgain={() => void reread()} />
      ) : (
        <EmptyList words="Couldn't find this frat." />
      )}
      {drawer === "members" ? <Members the={the} onClose={shut} /> : null}
      {drawer === "more" ? (
        <FratMenu
          the={the}
          onClose={shut}
          onLeft={() => {
            shut();
            toast(`You left ${frat?.name ?? "the frat"}`);
            router.replace(MY_FRATS);
          }}
        />
      ) : null}
    </div>
  );
}
