"use client";

// Who somebody is, from their name alone: the same person their page shows
// (app/(app)/profile/[username]/page.tsx), read when they are tapped.

import { useMemo } from "react";
import { useDemoMode } from "@/components/beta/DemoModeContext";
import { personaPerson } from "@/components/profile/personaPerson";
import { useRead } from "@/components/token/phone/useRead";
import { demoMutualFollowers, demoPersonaProfile, demoProfilePortfolio, demoProfileTrading, demoStatsForRealUser } from "@/lib/profile-demo";
import type { PersonCard } from "@/lib/profile/card";
import type { PersonHead } from "./types";

/** With the Demo switch on, what their account has none of is filled in as on their page. */
function realPerson(card: PersonCard, demo: boolean): PersonHead {
  const made = demoStatsForRealUser(card.username, demo);
  const both = card.mutualCount > 0 ? card : demoMutualFollowers(card.username, demo);
  return {
    ...card,
    followersCount: card.followersCount || (made?.followersCount ?? 0),
    followingCount: card.followingCount || (made?.followingCount ?? 0),
    mutualFollowers: both.mutualFollowers,
    mutualCount: both.mutualCount,
    portfolio: demoProfilePortfolio(card.username, demo),
    trading: demoProfileTrading(card.username, demo),
  };
}

export interface Person {
  /** Null while they are read. */
  person: PersonHead | null;
  topHundred: boolean;
  /** Nobody has that name. */
  missing: boolean;
  failed: boolean;
  again: () => void;
}

export function usePerson(username: string): Person {
  const demo = useDemoMode();
  const cast = useMemo(() => {
    const of = demoPersonaProfile(username, demo);
    return of && personaPerson(of, demo);
  }, [username, demo]);
  const { data, status, failed, reload } = useRead<PersonCard>(cast ? null : `/api/users/${encodeURIComponent(username)}/card`);
  const card = status === 200 ? data : null;
  const person = useMemo(() => cast ?? (card && realPerson(card, demo)), [cast, card, demo]);
  return {
    person,
    topHundred: cast ? true : (card?.topHundred ?? false),
    missing: status === 404,
    failed: !person && (failed || (status !== null && status !== 200 && status !== 404)),
    again: reload,
  };
}
