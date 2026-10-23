"use client";

// The people picker behind the New Message modal and the group-members
// modal: a Suggested list (people you follow + your followers, deduped) and
// a debounced live search over /api/users/search. Lifted out of
// NewMessageModal so the add-members flow (beta item 1) uses the exact same
// sources instead of a second copy.
//
// NO FILLER LIST. The suggestions used to fall back to fixture ids under
// DEMO_MODE for an account with no follows/followers — those ids have no
// User row, so every create answered 404. An empty list is honest; the
// modals tell the user to search instead.

import { useEffect, useState } from "react";

export interface Person {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export function usePeopleSuggestions() {
  const [people, setPeople] = useState<Person[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const me = (await fetch("/api/me").then((r) => r.json()))?.user;
        const uname: string | undefined = me?.username;
        if (!uname) throw new Error("no-user");
        const [fol, fer] = await Promise.all([
          fetch(`/api/users/${uname}/following?limit=30`).then((r) => r.json()).catch(() => ({ users: [] })),
          fetch(`/api/users/${uname}/followers?limit=30`).then((r) => r.json()).catch(() => ({ users: [] })),
        ]);
        const seen = new Set<string>();
        const merged: Person[] = [...(fol.users ?? []), ...(fer.users ?? [])]
          .map((u: Person) => ({
            id: u.id,
            username: u.username,
            displayName: u.displayName ?? null,
            avatarUrl: u.avatarUrl ?? null,
          }))
          .filter((u: Person) => (seen.has(u.id) ? false : (seen.add(u.id), true)));
        if (!cancelled) setPeople(merged);
      } catch {
        if (!cancelled) setPeople([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return { people, loading };
}

export function usePeopleSearch(q: string) {
  const [results, setResults] = useState<Person[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!q.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const d = await fetch(`/api/users/search?q=${encodeURIComponent(q)}`).then((r) => r.json());
        setResults(d.users ?? []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  return { results, searching };
}
