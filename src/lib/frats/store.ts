// Frat data layer — the /api/frats adapter (server-first since the model
// landed) plus the localStorage store that persists frats created in THIS
// browser and per-frat token links (the + → Link a Token action, which
// must also work on the demo cohort). Same storage discipline as
// lib/syndicates/store.ts: hydrate AFTER mount, tolerate corrupt/absent
// data, never throw in private mode. localStorage stays as the offline
// mirror + the optimistic overlay layer for server frats.

import { demoExtrasFor } from "@/lib/communities/demo";
import type { LastSaid } from "./last";
import type { SerializedFrat } from "./serialize";
import type { FratMemberVM, FratVM } from "./demo";

/** Wire → view-model adapter. The API deliberately ships no art fields
 *  (serialize.ts keeps paint out of route handlers), so the seed/motif/hue
 *  derive here EXACTLY the way the create flow derives its own — same name
 *  in, same art out, on every device. */
export function fratFromServer(sf: SerializedFrat): FratVM {
  const artSeed = (sf.name.trim() || "FRAT").toUpperCase();
  const extras = demoExtrasFor(artSeed);
  return {
    id: sf.id,
    name: sf.name,
    tagline: sf.tagline,
    imageUrl: sf.imageUrl,
    artSeed,
    motif: extras.motif,
    hue: extras.hue,
    members: sf.members.map((m) => ({
      handle: m.handle,
      displayName: m.displayName,
      avatarUrl: m.avatarUrl,
      ...(m.founder ? { founder: true } : {}),
      // Carried through so the room decides membership by ACCOUNT, not by the
      // frozen roster handle — see the note in FratRoom.
      userId: m.userId,
      username: m.username,
      ...(m.badges ? { badges: m.badges } : {}),
    })),
    ageDays: sf.ageDays,
    linkedMint: sf.linkedMint,
    ...(sf.subscriberGated ? { subscriberGated: true } : {}),
    ...(sf.payoutsEnabled ? { payoutsEnabled: true } : {}),
    bannerUrl: sf.bannerUrl,
    creatorHandle: sf.creatorHandle,
    creatorId: sf.creatorId,
  };
}

/** GET /api/frats (?mine=1 → the caller's own). [] on ANY failure —
 *  offline/signed-out surfaces degrade to the local stores, never throw. */
export async function fetchServerFrats(opts?: {
  mine?: boolean;
}): Promise<FratVM[]> {
  try {
    const res = await fetch(opts?.mine ? "/api/frats?mine=1" : "/api/frats", {
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      ok?: boolean;
      frats?: SerializedFrat[];
    };
    if (!data.ok || !Array.isArray(data.frats)) return [];
    return data.frats.map(fratFromServer);
  } catch {
    return [];
  }
}

export type MyFrat = FratVM & { last: LastSaid | null };

/** GET /api/frats?mine=1 with what was last said in each (My Frats). Null on
 *  any failure: nobody is told they are in none because a read was lost. */
export async function fetchMyFrats(): Promise<MyFrat[] | null> {
  try {
    const res = await fetch("/api/frats?mine=1", { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      frats?: (SerializedFrat & { last?: LastSaid | null })[];
    };
    if (!data.ok || !Array.isArray(data.frats)) return null;
    return data.frats.map((f) => ({ ...fratFromServer(f), last: f.last ?? null }));
  } catch {
    return null;
  }
}

/** GET /api/frats/[id] — null on 404/any failure (demo-cohort and
 *  local-only ids fall through to the client-side resolution). */
export async function fetchServerFrat(id: string): Promise<FratVM | null> {
  try {
    const res = await fetch(`/api/frats/${encodeURIComponent(id)}`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; frat?: SerializedFrat };
    if (!data.ok || !data.frat) return null;
    return fratFromServer(data.frat);
  } catch {
    return null;
  }
}

const KEY = "sigma:squads:v1";
const LINKS_KEY = "sigma:squad-links:v1";
const MEMBERS_KEY = "sigma:frat-members:v1";

export function loadLocalFrats(): FratVM[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Shape check covers every field the board/room dereference — a
    // corrupt row drops silently rather than white-screening the page.
    return parsed.filter((s): s is FratVM => {
      if (typeof s !== "object" || s === null) return false;
      const v = s as FratVM;
      return (
        typeof v.id === "string" &&
        typeof v.name === "string" &&
        typeof v.tagline === "string" &&
        typeof v.artSeed === "string" &&
        typeof v.motif === "string" &&
        typeof v.hue === "number" &&
        (v.linkedMint === undefined ||
          v.linkedMint === null ||
          typeof v.linkedMint === "string") &&
        Array.isArray(v.members) &&
        v.members.every(
          (m) =>
            typeof m === "object" &&
            m !== null &&
            typeof m.handle === "string" &&
            typeof m.displayName === "string"
        )
      );
    });
  } catch {
    return [];
  }
}

export function saveLocalFrat(s: FratVM): void {
  try {
    const all = [s, ...loadLocalFrats().filter((x) => x.id !== s.id)];
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* private mode / quota — in-memory state still shows it this session. */
  }
}

/** Token links live in their own map so DEMO frats (which never enter
 *  the local array) can link too; loadFratLink overlays on read. */
export function loadFratLink(fratId: string): string | null {
  try {
    const raw = window.localStorage.getItem(LINKS_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const v = (parsed as Record<string, unknown>)[fratId];
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/** The whole overlay map in one read (board rows). */
export function loadFratLinks(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(LINKS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>))
      if (typeof v === "string") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/** Admin roster edits (Manage Members) — an overlay like links, so the
 *  demo cohort's rosters are editable too. The real PATCH /api/frats
 *  members endpoint must re-check the caller is the frat's admin. */
export function loadFratMembers(fratId: string): FratMemberVM[] | null {
  try {
    const raw = window.localStorage.getItem(MEMBERS_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const v = (parsed as Record<string, unknown>)[fratId];
    if (!Array.isArray(v)) return null;
    const rows = v.filter(
      (m): m is FratMemberVM =>
        typeof m === "object" &&
        m !== null &&
        typeof (m as FratMemberVM).handle === "string" &&
        typeof (m as FratMemberVM).displayName === "string"
    );
    return rows.length > 0 ? rows : null;
  } catch {
    return null;
  }
}

/** The whole roster-overlay map in one read (board rows). */
export function loadFratMembersMap(): Record<string, FratMemberVM[]> {
  try {
    const raw = window.localStorage.getItem(MEMBERS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const out: Record<string, FratMemberVM[]> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(v)) continue;
      const rows = v.filter(
        (m): m is FratMemberVM =>
          typeof m === "object" &&
          m !== null &&
          typeof (m as FratMemberVM).handle === "string" &&
          typeof (m as FratMemberVM).displayName === "string"
      );
      if (rows.length > 0) out[k] = rows;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveFratMembers(fratId: string, members: FratMemberVM[]): void {
  try {
    const raw = window.localStorage.getItem(MEMBERS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    const map =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    map[fratId] = members;
    window.localStorage.setItem(MEMBERS_KEY, JSON.stringify(map));
  } catch {
    /* private mode / quota. */
  }
}

export function saveFratLink(fratId: string, mint: string | null): void {
  try {
    const raw = window.localStorage.getItem(LINKS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    const map =
      typeof parsed === "object" && parsed !== null
        ? (parsed as Record<string, unknown>)
        : {};
    if (mint === null) delete map[fratId];
    else map[fratId] = mint;
    window.localStorage.setItem(LINKS_KEY, JSON.stringify(map));
  } catch {
    /* private mode / quota. */
  }
}
