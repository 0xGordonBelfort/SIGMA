// Local Frat store — persists frats created through the Create flow in
// THIS browser plus per-frat token links (the + → Link a Token action,
// which must also work on the demo cohort). Same storage discipline as
// lib/syndicates/store.ts: hydrate AFTER mount, tolerate corrupt/absent
// data, never throw in private mode.
//
// TODO: replace with POST/GET /api/frats (+ PATCH link) once the model
// lands — the link endpoint must re-check the caller is a frat admin.

import type { FratVM } from "./demo";

const KEY = "sigma:squads:v1";
const LINKS_KEY = "sigma:squad-links:v1";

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
