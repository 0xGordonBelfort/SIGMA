"use client";

// Beta feedback notes: a scratch pad for notes typed live during tester and
// investor sessions. TEMPORARY beta control (2026-10-19), removed together
// with src/components/beta.
//
// Per browser, localStorage only: no server, no table, no migration. A note
// leaves this browser only when someone copies or downloads the compiled
// prompt from the pad's footer (FeedbackPad.tsx). Getting testers' notes to
// the founder automatically would need a table, which was not asked for.
//
// ⚠️ THE KEYS ARE DELIBERATELY OUTSIDE THE `sigma:` NAMESPACE.
// clearUserLocalState() sweeps every `sigma:` key on sign-out, on account
// switch (which then reloads the page), on /login?switch and during
// onboarding. A mid-demo account switch is exactly when these notes matter,
// so they live under `sigmabeta.` and survive it; each note records who
// typed it (`by`) instead of being scoped to a user.
//
// Store shape modelled on quickbuy.ts (try/catch around every access, a
// change signal, cross-tab `storage` sync), read through useSyncExternalStore
// with an EMPTY server snapshot so the first client render matches the
// server's and nothing mismatches on hydration.

import { useSyncExternalStore } from "react";

export const FEEDBACK_STORAGE_KEY = "sigmabeta.feedback.v1";
export const FEEDBACK_DRAFT_KEY = "sigmabeta.feedback.draft.v1";

/** A long demo still fits; past this the OLDEST notes fall off, because the
 *  newest are the ones a live session is still typing. ~2 MB worst case,
 *  inside every browser's localStorage quota. */
export const FEEDBACK_MAX_NOTES = 500;
export const FEEDBACK_MAX_CHARS = 4000;

export type FeedbackRoomKind = "real" | "demo";

export interface FeedbackRoomContext {
  id: string;
  title: string | null;
  /** By the shared demo-id contract (isDemoRoomId), not by the room's title. */
  kind: FeedbackRoomKind;
  /** modal / dock / minimized: where the room was when the note was typed. */
  surface: string;
}

export interface FeedbackNote {
  v: 1;
  id: string;
  /** ISO 8601, UTC. */
  createdAt: string;
  /** origin + pathname + search. The hash is stripped. */
  url: string;
  /** pathname only, for the list chip and the export heading. */
  path: string;
  text: string;
  /** The @handle (without the @) of whoever was signed in when it was typed. */
  by: string;
  demoOn: boolean;
  /** The live room open at the time. Rooms never appear in the URL (the room
   *  is an app-wide overlay), so without this a note typed in a room would
   *  only say which page sat underneath it. */
  room: FeedbackRoomContext | null;
  viewport: { w: number; h: number } | null;
}

export type NewFeedbackNote = Omit<FeedbackNote, "v" | "id" | "createdAt">;

const EMPTY: FeedbackNote[] = [];

// ── storage access ───────────────────────────────────────────────────────

function storage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
  } catch {
    // Accessing the property itself throws when site data is blocked.
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Validate one stored entry. Anything malformed is dropped rather than
 *  repaired: localStorage is writable by hand and by older builds. */
function toNote(x: unknown): FeedbackNote | null {
  if (!isRecord(x) || x.v !== 1) return null;
  const { id, createdAt, url, path, text, by, demoOn, room, viewport } = x;
  if (typeof id !== "string" || !id) return null;
  if (typeof createdAt !== "string" || Number.isNaN(Date.parse(createdAt)))
    return null;
  if (typeof url !== "string" || typeof path !== "string") return null;
  if (typeof text !== "string" || !text) return null;
  if (typeof by !== "string" || typeof demoOn !== "boolean") return null;

  let roomOut: FeedbackRoomContext | null = null;
  if (room !== null && room !== undefined) {
    if (!isRecord(room) || typeof room.id !== "string") return null;
    if (room.kind !== "real" && room.kind !== "demo") return null;
    roomOut = {
      id: room.id,
      title: typeof room.title === "string" ? room.title : null,
      kind: room.kind,
      surface: typeof room.surface === "string" ? room.surface : "",
    };
  }

  let viewportOut: FeedbackNote["viewport"] = null;
  if (
    isRecord(viewport) &&
    typeof viewport.w === "number" &&
    typeof viewport.h === "number" &&
    Number.isFinite(viewport.w) &&
    Number.isFinite(viewport.h)
  ) {
    viewportOut = { w: viewport.w, h: viewport.h };
  }

  return {
    v: 1,
    id,
    createdAt,
    url,
    path,
    text: text.slice(0, FEEDBACK_MAX_CHARS),
    by,
    demoOn,
    room: roomOut,
    viewport: viewportOut,
  };
}

function parseNotes(raw: string | null): FeedbackNote[] {
  if (!raw) return EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY;
    const out: FeedbackNote[] = [];
    for (const item of parsed) {
      const note = toNote(item);
      if (note) out.push(note);
    }
    return out.slice(-FEEDBACK_MAX_NOTES);
  } catch {
    return EMPTY;
  }
}

// useSyncExternalStore compares snapshots by identity, so the parsed array is
// cached against the raw string it came from: an unchanged key returns the
// SAME array (no re-render loop), any write returns a new one.
let cachedRaw: string | null | undefined;
let cachedNotes: FeedbackNote[] = EMPTY;

// Set only when a write could not reach localStorage (private mode, quota,
// blocked site data). The pad then keeps working from memory for the life of
// this page and says so, instead of silently losing what was just typed.
let memoryNotes: FeedbackNote[] | null = null;

const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

/** Every stored note, oldest first. [] when storage is unreadable or corrupt. */
export function readNotes(): FeedbackNote[] {
  if (memoryNotes) return memoryNotes;
  const s = storage();
  if (!s) return EMPTY;
  let raw: string | null;
  try {
    raw = s.getItem(FEEDBACK_STORAGE_KEY);
  } catch {
    return EMPTY;
  }
  if (raw === cachedRaw) return cachedNotes;
  cachedRaw = raw;
  cachedNotes = parseNotes(raw);
  return cachedNotes;
}

function writeNotes(next: FeedbackNote[]): void {
  const s = storage();
  let persisted = false;
  if (s) {
    try {
      if (next.length === 0) {
        s.removeItem(FEEDBACK_STORAGE_KEY);
        cachedRaw = null;
        cachedNotes = EMPTY;
      } else {
        const raw = JSON.stringify(next);
        s.setItem(FEEDBACK_STORAGE_KEY, raw);
        cachedRaw = raw;
        cachedNotes = next;
      }
      persisted = true;
    } catch {
      /* fall through to the in-memory copy */
    }
  }
  memoryNotes = persisted ? null : next;
  emit();
}

/** False when the last write could not be saved to this browser. */
export function feedbackNotesPersisted(): boolean {
  return memoryNotes === null;
}

/** What only this page's memory holds, and a reload would lose: the notes
 *  when the last write could not reach storage, and a half-typed draft that
 *  could not be saved either. All zero / false whenever storage works.
 *  DemoModeProvider will not auto-reload over it and the demo switch warns
 *  first (both in DemoModeContext.tsx / BetaHeaderControls.tsx). */
export function unsavedFeedback(): { notes: number; draft: boolean } {
  return {
    notes: memoryNotes?.length ?? 0,
    draft: memoryDraft !== null && memoryDraft.trim() !== "",
  };
}

/** True when a reload would lose notes (or a draft) this browser never saved. */
export function hasUnsavedFeedback(): boolean {
  const u = unsavedFeedback();
  return u.notes > 0 || u.draft;
}

function newId(): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) {
      return crypto.randomUUID();
    }
  } catch {
    /* insecure context: fall through */
  }
  return `fb-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

/** Stamp id + createdAt and append. Returns null for an empty note. */
export function addNote(
  input: NewFeedbackNote,
  now: Date = new Date()
): FeedbackNote | null {
  const text = input.text.trim().slice(0, FEEDBACK_MAX_CHARS);
  if (!text) return null;
  const note: FeedbackNote = {
    v: 1,
    id: newId(),
    createdAt: now.toISOString(),
    url: input.url,
    path: input.path,
    text,
    by: input.by,
    demoOn: input.demoOn,
    room: input.room
      ? {
          id: input.room.id,
          title: input.room.title ? oneLine(input.room.title) : null,
          kind: input.room.kind,
          surface: input.room.surface,
        }
      : null,
    viewport: input.viewport,
  };
  writeNotes([...readNotes(), note].slice(-FEEDBACK_MAX_NOTES));
  return note;
}

export function deleteNote(id: string): void {
  const current = readNotes();
  const next = current.filter((n) => n.id !== id);
  if (next.length !== current.length) writeNotes(next);
}

export function clearNotes(): void {
  writeNotes([]);
}

// ── draft ────────────────────────────────────────────────────────────────
// Persisted on every keystroke: flipping the demo switch reloads the page,
// and a half-typed note must come back with it.
//
// When storage refuses the write, the draft is kept in memory instead, like
// the notes: it then survives closing and reopening the pad (which unmounts
// it) for the life of the page, and unsavedFeedback() counts it, so a reload
// is never silent about it. "" is a real in-memory value (cleared), distinct
// from null (storage is the truth).
let memoryDraft: string | null = null;

export function readDraft(): string {
  if (memoryDraft !== null) return memoryDraft;
  const s = storage();
  if (!s) return "";
  try {
    return (s.getItem(FEEDBACK_DRAFT_KEY) ?? "").slice(0, FEEDBACK_MAX_CHARS);
  } catch {
    return "";
  }
}

export function writeDraft(text: string): void {
  const next = text.slice(0, FEEDBACK_MAX_CHARS);
  const s = storage();
  if (s) {
    try {
      if (next) s.setItem(FEEDBACK_DRAFT_KEY, next);
      else s.removeItem(FEEDBACK_DRAFT_KEY);
      memoryDraft = null;
      return;
    } catch {
      /* fall through to the in-memory copy */
    }
  }
  memoryDraft = next;
}

// ── React binding ────────────────────────────────────────────────────────

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  // Another tab added or cleared notes. `key === null` is storage.clear().
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === FEEDBACK_STORAGE_KEY) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

function getServerSnapshot(): FeedbackNote[] {
  return EMPTY;
}

/** Live notes, oldest first. [] on the server and during hydration. */
export function useFeedbackNotes(): FeedbackNote[] {
  return useSyncExternalStore(subscribe, readNotes, getServerSnapshot);
}

// ── formatting + export ──────────────────────────────────────────────────

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Local wall-clock time with seconds: `2026-10-19 14:03:12`. */
export function formatNoteTime(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  );
}

function timeZoneLabel(at: Date): string {
  let name = "";
  try {
    name = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  } catch {
    /* no Intl time zone data */
  }
  const off = -at.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  const utc = `UTC${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
  return name ? `${name}, ${utc}` : utc;
}

/** `sigma-beta-feedback-2026-10-19-1403.md` */
export function feedbackFileName(now: Date): string {
  return (
    `sigma-beta-feedback-${now.getFullYear()}-${pad2(now.getMonth() + 1)}-` +
    `${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}.md`
  );
}

// Kept generic on purpose. Product copy pasted in from CLAUDE.md would carry
// words that scripts/verify-fee-invariants.ts §4c forbids anywhere under src/.
const BRIEF = [
  "You are helping refine Sigma, a social trading app in beta. Each note was typed live during a tester or investor session, with the page it was written on, whether a live room was open, and whether demo content was on. Please:",
  "1) group into themes and merge duplicates;",
  "2) label each item bug / UX-design / copy / feature request / question;",
  "3) name the page or route and propose a concrete change, ordered by impact;",
  "4) list anything ambiguous as a question instead of guessing.",
].join("\n");

function roomLine(note: FeedbackNote): string {
  if (!note.room) return "Room: none";
  const title = note.room.title ? `"${note.room.title}"` : "untitled";
  const where = note.room.surface ? `, ${note.room.surface}` : "";
  return `Room: ${title} (${note.room.kind} space, id ${note.room.id}${where})`;
}

function quote(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => (l.trim() ? `> ${l}` : ">"))
    .join("\n");
}

/**
 * PURE. Compile the notes into one Markdown prompt for an assistant, oldest
 * first. Every note carries its page URL, its local time (heading) and the
 * exact ISO instant (UTC, to line up with server logs), its room and demo
 * state, and its text as a blockquote.
 */
export function compileFeedbackPrompt(
  notes: readonly FeedbackNote[],
  opts: { username: string; origin: string; now: Date }
): string {
  const sorted = notes
    .map((n, i) => ({ n, i, t: Date.parse(n.createdAt) }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.n);
  const count = sorted.length;
  const by = opts.username ? `@${opts.username}` : "an unknown user";
  const tz = timeZoneLabel(opts.now);
  const exported = formatNoteTime(opts.now);

  const out: string[] = [];
  out.push(`# Sigma beta feedback — ${count} ${count === 1 ? "note" : "notes"}`);
  out.push("");
  if (count === 0) {
    out.push(
      `No notes yet. Exported ${exported} (${tz}) by ${by} on ${opts.origin}.`
    );
    return out.join("\n") + "\n";
  }
  const first = formatNoteTime(sorted[0]!.createdAt);
  const last = formatNoteTime(sorted[count - 1]!.createdAt);
  out.push(
    `Collected ${first} → ${last} (${tz}) by ${by} on ${opts.origin}. Exported ${exported}.`
  );
  out.push("");
  out.push(BRIEF);
  out.push("");
  out.push("## Notes");

  sorted.forEach((note, idx) => {
    const page = [`Page: ${note.url}`, `UTC ${note.createdAt}`];
    if (note.viewport) page.push(`Viewport ${note.viewport.w}×${note.viewport.h}`);
    const ctx = [roomLine(note), `Demo: ${note.demoOn ? "on" : "off"}`];
    // Notes survive an account switch, so a session can hold several authors.
    if (note.by && note.by !== opts.username) ctx.push(`By @${note.by}`);
    out.push("");
    out.push(`### ${idx + 1} · ${formatNoteTime(note.createdAt)} · ${note.path || "/"}`);
    out.push(page.join(" · "));
    out.push(ctx.join(" · "));
    out.push("");
    out.push(quote(note.text));
  });

  return out.join("\n") + "\n";
}
