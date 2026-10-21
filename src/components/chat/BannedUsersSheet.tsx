"use client";

// BannedUsersSheet — the room owner's list of who is banned from a chat room,
// opened from the room's + menu (ChatRoom's "Banned users", offered only to
// the server's admin of a room that has an owner: c- / sq- / s- / col-).
//
// It reads GET /api/rooms/[roomKey]/bans (owner only; 403 NOT_ADMIN to anyone
// else) — the LIVE bans, newest first as the server orders them — and Unban
// is the rooms API's PATCH {action: "unban", userId}. A row leaves the list
// only after that PATCH answers ok — or NOT_FOUND, the server saying no live
// ban exists (lifted from another tab) — (founder 2026-10-19: no action shows
// success unless it happened); any other refusal keeps the row and says why.
// A lift that happened is true for whatever list is showing when its answer
// lands, a reopened sheet's included, and a list read while a lift was still
// on the wire never brings that person back. The ban row itself is never
// deleted on the server — unban stamps liftedAt.
//
// The same answer tells the room that owns the sheet (onUnbanned): the
// person's history is the server's again, so the room lifts the ban it
// remembered and reads its first page — the owner sees the messages back at
// once, not on the next full page load.

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ban, Loader2, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import {
  MODERATION_NO_ANSWER,
  fetchRoomBans,
  unbanRoomUser,
  type RoomBanEntry,
  type ServerRoomMessage,
} from "@/lib/chat/serverSync";

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; bans: RoomBanEntry[] };

function loadFailureCopy(error: string): string {
  if (error === "NOT_ADMIN") return "Only this room's owner can see its bans.";
  if (error === "UNAUTHORIZED") return "Sign in again to see this room's bans.";
  if (error === "RATE_LIMITED") return "Too many requests — wait a moment and try again.";
  return "Couldn't load the banned list.";
}

function unbanFailureCopy(error: string, handle: string): string {
  switch (error) {
    case "NOT_ADMIN":
      return "Only this room's owner can unban.";
    case "RATE_LIMITED":
      return "Too many moderation actions — wait a minute and try again.";
    case "UNAUTHORIZED":
      return "Sign in again to unban.";
    case MODERATION_NO_ANSWER:
      return `No answer from the server — @${handle} may still be banned.`;
    default:
      return `Couldn't unban @${handle}.`;
  }
}

function bannedOn(iso: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });
}

export function BannedUsersSheet({
  roomKey,
  roomName,
  open,
  onClose,
  onUnbanned,
}: {
  roomKey: string;
  roomName: string;
  open: boolean;
  onClose: () => void;
  /** No live ban exists for `entry` in `room` now — called exactly where the
   *  row leaves the list: the unban answered ok (`lifted`, with the server's
   *  "unban" notice when it sent one) or NOT_FOUND (lifted elsewhere; no
   *  notice, `lifted` false). Never on a refusal or no answer. Called for a
   *  lift that lands after the sheet closed too: the lift happened. */
  onUnbanned?: (
    room: string,
    entry: RoomBanEntry,
    notice: ServerRoomMessage | null,
    lifted: boolean
  ) => void;
}) {
  const onUnbannedRef = useRef(onUnbanned);
  onUnbannedRef.current = onUnbanned;
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  /** Unban in flight, by user id. */
  const [busy, setBusy] = useState<Record<string, true>>({});
  /** The last refusal, by user id — the row stays and says why. */
  const [rowError, setRowError] = useState<Record<string, string>>({});
  /** Bumped per open: a list read or a refusal from an earlier open (or a
   *  closed sheet) never lands on the list. */
  const sessionRef = useRef(0);
  /** Unbans on the wire, across a close and reopen (busy is per open). */
  const inflightRef = useRef<Set<string>>(new Set());
  /** Counts every lift answered; `liftedRef` holds when each user's last
   *  lift answered. A list read that began before a lift answered may
   *  predate it — that person is not on it. */
  const liftSeqRef = useRef(0);
  const liftedRef = useRef<Map<string, number>>(new Map());

  const reload = useCallback(async () => {
    const session = ++sessionRef.current;
    const since = liftSeqRef.current;
    setLoad({ kind: "loading" });
    setRowError({});
    setBusy(Object.fromEntries([...inflightRef.current].map((id) => [id, true as const])));
    const res = await fetchRoomBans(roomKey);
    if (session !== sessionRef.current) return;
    setLoad(
      res.ok
        ? {
            kind: "ready",
            bans: res.bans.filter((b) => (liftedRef.current.get(b.userId) ?? -1) <= since),
          }
        : { kind: "error", message: loadFailureCopy(res.error) }
    );
  }, [roomKey]);

  useEffect(() => {
    if (!open) {
      sessionRef.current += 1;
      setBusy({});
      return;
    }
    void reload();
  }, [open, reload]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function unban(b: RoomBanEntry) {
    if (busy[b.userId] || inflightRef.current.has(b.userId)) return;
    const session = sessionRef.current;
    inflightRef.current.add(b.userId);
    setBusy((p) => ({ ...p, [b.userId]: true }));
    setRowError((p) => {
      const rest = { ...p };
      delete rest[b.userId];
      return rest;
    });
    let res: Awaited<ReturnType<typeof unbanRoomUser>>;
    try {
      res = await unbanRoomUser(roomKey, b.userId);
    } finally {
      inflightRef.current.delete(b.userId);
    }
    setBusy((p) => {
      if (!p[b.userId]) return p;
      const rest = { ...p };
      delete rest[b.userId];
      return rest;
    });
    if (!res.ok && res.error !== "NOT_FOUND") {
      if (session !== sessionRef.current) return;
      setRowError((p) => ({ ...p, [b.userId]: unbanFailureCopy(res.error, b.handle) }));
      return;
    }
    // ok: the server lifted it. NOT_FOUND: no live ban exists (lifted from
    // another tab) — the list must not say banned either. Only now does the
    // row leave, from whatever list shows (a reopened sheet's included), and
    // a list read that began before this answer cannot bring it back.
    liftedRef.current.set(b.userId, ++liftSeqRef.current);
    setLoad((cur) =>
      cur.kind === "ready"
        ? { kind: "ready", bans: cur.bans.filter((x) => x.userId !== b.userId) }
        : cur
    );
    // The room it was lifted in (this call's own roomKey) shows their
    // history again at once.
    onUnbannedRef.current?.(roomKey, b, res.ok ? res.notice : null, res.ok);
  }

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-end justify-center p-4 sm:items-center">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/70"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Banned from ${roomName}`}
        className="relative w-full max-w-[420px] overflow-hidden rounded-3xl border border-ink-600 bg-ink-800 shadow-[0_28px_70px_-18px_rgba(0,0,0,0.95)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-ink-700/60 px-5 py-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-[15px] font-bold text-white">
              <Ban size={15} className="text-rose-300" /> Banned users
            </h2>
            <p className="mt-0.5 truncate text-[12px] text-ink-400">
              Who can&apos;t read or post in {roomName}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-ink-300 transition hover:text-white active:scale-95"
          >
            <X size={13} />
          </button>
        </div>

        <div className="max-h-[52vh] overflow-y-auto px-3 py-3">
          {load.kind === "loading" && (
            <p className="flex items-center justify-center gap-2 px-2 py-8 text-center text-[13px] text-ink-400">
              <Loader2 size={14} className="animate-spin" /> Loading…
            </p>
          )}
          {load.kind === "error" && (
            <div className="flex flex-col items-center gap-2 px-2 py-8 text-center">
              <p className="text-[13px] text-ink-400">{load.message}</p>
              <button
                type="button"
                onClick={() => void reload()}
                className="text-[12.5px] font-bold text-white underline-offset-2 transition hover:underline"
              >
                Try again
              </button>
            </div>
          )}
          {load.kind === "ready" && load.bans.length === 0 && (
            <p className="px-2 py-8 text-center text-[13px] text-ink-500">
              No one is banned from this chat.
            </p>
          )}
          {load.kind === "ready" && load.bans.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {load.bans.map((b) => {
                const on = bannedOn(b.createdAt);
                const err = rowError[b.userId];
                return (
                  <li
                    key={b.userId}
                    className="rounded-xl border border-white/10 bg-white/[0.03] p-2"
                  >
                    <div className="flex items-center gap-2.5">
                      <Avatar
                        src={b.avatarUrl}
                        alt={b.displayName}
                        size={34}
                        className="!rounded-lg shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-extrabold leading-tight text-white">
                          {b.displayName}
                        </span>
                        <span className="mt-0.5 block truncate text-[10.5px] font-semibold text-ink-400">
                          @{b.handle}
                          {on ? ` · banned ${on}` : ""}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void unban(b)}
                        disabled={busy[b.userId] === true}
                        className="inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-ink-600 bg-ink-900/70 px-3 text-[12px] font-bold text-white transition hover:border-ink-500 disabled:opacity-60"
                      >
                        {busy[b.userId] ? <Loader2 size={12} className="animate-spin" /> : null}
                        Unban
                      </button>
                    </div>
                    {b.reason && (
                      <p className="mt-1.5 break-words pl-[44px] text-[11.5px] leading-snug text-ink-300">
                        “{b.reason}”
                      </p>
                    )}
                    {err && (
                      <p role="alert" className="mt-1.5 pl-[44px] text-[11.5px] font-semibold text-rose-300">
                        {err}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
