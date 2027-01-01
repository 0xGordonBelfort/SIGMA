"use client";

// What the frat's room and its page share: its picture, one of its members, and how it stands with
// the payouts.

import type { ReactNode } from "react";
import Link from "next/link";
import { BadgeCheck, Crown } from "lucide-react";
import { CommunityArt } from "@/components/communities/CommunityArt";
import { BadgeRow } from "@/components/org/BadgeIcon";
import p from "@/components/profile/phone/people.module.css";
import { Avatar } from "@/components/ui/Avatar";
import type { FratMemberVM, FratVM } from "@/lib/frats/demo";
import { cn } from "@/lib/utils";
import { hasPage, isVerified, marksOn, nameOn, payoutsLine, verifiedIn } from "./frat";
import s from "./frats.module.css";

/** The one picture it has everywhere on the phone: a painted one is another for every `tag`. */
export function FratArt({ frat, size }: { frat: Pick<FratVM, "artSeed" | "motif" | "hue" | "imageUrl">; size: number }) {
  return (
    <span className={s.art} style={{ width: size, height: size, borderRadius: Math.round(size * 0.26) }} aria-hidden="true">
      <CommunityArt ticker={frat.artSeed} motif={frat.motif} hue={frat.hue} imageUrl={frat.imageUrl ?? null} tag="tile" loading="eager" />
    </span>
  );
}

/** Somebody's picture, name and handle, as the people drawer has them. */
export function MemberWords({ m }: { m: FratMemberVM }) {
  const marks = marksOn(m);
  return (
    <>
      <Avatar src={m.avatarUrl} alt={nameOn(m)} size={46} className="!rounded-[10px]" />
      <span className={p.words}>
        <span className={p.name}>
          <span className={p.nameWords}>{m.displayName}</span>
          {marks.length > 0 ? <BadgeRow badges={marks} size={15} max={2} /> : null}
          {m.founder ? <Crown size={15} strokeWidth={2.4} className={s.crown} aria-label="Founder" /> : null}
        </span>
        <span className={p.handle}>@{nameOn(m)}</span>
      </span>
      {isVerified(m) ? <span className={s.verified}>Verified</span> : null}
    </>
  );
}

/** One of its members. A tap opens theirs; a seat nobody's account is behind leads nowhere. */
export function MemberRow({ frat, m }: { frat: FratVM; m: FratMemberVM }) {
  return (
    <div className={p.row}>
      {hasPage(frat, m) ? (
        <Link href={`/profile/${encodeURIComponent(nameOn(m))}`} className={p.who}>
          <MemberWords m={m} />
        </Link>
      ) : (
        <span className={p.who}>
          <MemberWords m={m} />
        </span>
      )}
    </div>
  );
}

/** Nothing until what its members wear is known. */
export function PayoutsWords({ frat }: { frat: FratVM }): ReactNode {
  const verified = verifiedIn(frat);
  if (verified === undefined) return null;
  const { words, unlocked } = payoutsLine(frat, verified);
  return (
    <p className={cn(s.payouts, unlocked && s.unlocked)}>
      <BadgeCheck size={16} strokeWidth={2.2} aria-hidden="true" />
      {words}
    </p>
  );
}
