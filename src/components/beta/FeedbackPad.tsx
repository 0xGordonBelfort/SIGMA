"use client";

// The beta feedback pad: a floating scratch pad for notes typed live during
// tester and investor sessions. TEMPORARY beta control (2026-10-19), removed
// with this folder. Storage and export live in src/lib/beta/feedbackNotes.ts.
//
// Mounted ONCE, by AppShell, right after LiveRoomHost: the pad has to outlive
// route changes and the routes where the shell bar is hidden, and it has to
// paint over every live-room surface. It portals to <body> at layer 210
// (the header-menu tier), above the docked room (85), the modal backdrop
// (118), the modal room (119), the minimized bubble (120; all in
// LiveRoomController.tsx) and the co-host invite toast (130).
// LiveSpacesDrawer (320) still covers it. The class itself is the only
// z-index literal in this file, so a gate can compare it directly.
//
// Unlike the header menus (TopBarMenuPortal) there is NO scrim and NO
// scroll-dismiss: the point is to keep typing while driving the app or a
// room. It closes on its X, on the header trigger, on Alt+Shift+N, or on Esc
// while focus is inside it.
//
// Never routed through the dock-or-modal rule (useDockOrModal): AppShell
// hides the whole dock shell while a room is docked, which is exactly when
// someone is taking notes in a room.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import {
  Check,
  ClipboardCopy,
  Download,
  NotebookPen,
  Trash2,
  X,
} from "lucide-react";
import {
  useBetaControls,
  useDemoMode,
} from "@/components/beta/DemoModeContext";
import { BetaDemoSwitch } from "@/components/beta/BetaHeaderControls";
import {
  closeFeedbackPad,
  toggleFeedbackPad,
  useFeedbackPadOpen,
} from "@/components/beta/feedbackPadState";
import { useLiveRoom } from "@/components/liveroom/LiveRoomController";
import { isDemoRoomId } from "@/lib/streams/demoRoomIds";
import {
  FEEDBACK_MAX_CHARS,
  addNote,
  clearNotes,
  compileFeedbackPrompt,
  deleteNote,
  feedbackFileName,
  feedbackNotesPersisted,
  formatNoteTime,
  readDraft,
  useFeedbackNotes,
  writeDraft,
  type FeedbackNote,
  type FeedbackRoomContext,
} from "@/lib/beta/feedbackNotes";

const PAD_ATTR = "data-feedback-pad";

function isTypingTarget(el: Element): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
}

/** Alt+Shift+N toggles the pad from anywhere, including the routes with no
 *  platform header (?token=, Terminal create mode) and while a modal room
 *  covers the bar. Matched on e.code because Option+Shift+N types a symbol on
 *  macOS, so e.key is not "N". Ignored while typing in any other field, so
 *  it never eats a keystroke meant for chat or search. */
function useFeedbackShortcut(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyN" || !e.altKey || !e.shiftKey) return;
      if (e.metaKey || e.ctrlKey || e.repeat) return;
      const t = e.target;
      if (t instanceof Element && isTypingTarget(t) && !t.closest(`[${PAD_ATTR}]`)) {
        return;
      }
      e.preventDefault();
      toggleFeedbackPad();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

export function FeedbackPadHost({ username }: { username: string }) {
  const controls = useBetaControls();
  const open = useFeedbackPadOpen();
  useFeedbackShortcut(controls !== null);
  // `open` is false on the server and during hydration, so document is only
  // touched on the client.
  if (!controls || !open) return null;
  return createPortal(<FeedbackPad username={username} />, document.body);
}

const BTN =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#232723] bg-[#161916] px-2.5 text-[12px] font-bold text-white transition hover:border-white/20 disabled:pointer-events-none disabled:opacity-40";

// THE TWO-STEP CONFIRMS IGNORE A DOUBLE-CLICK. Both confirms sit where their
// trigger was, so the second click of a double-click (or a double-tap) lands
// on the armed button. MouseEvent.detail is 2+ for that click; a keyboard
// press (0) or a separate click (1) still confirms. Some touch browsers
// report every tap as detail 1, so a confirm this soon after arming is
// ignored too — nobody reads "Delete?" and decides in 400 ms.
const ARM_GRACE_MS = 400;

function isRepeatClick(e: { detail: number }, armedAt: number): boolean {
  return e.detail > 1 || performance.now() - armedAt < ARM_GRACE_MS;
}

// Where a blob download can silently do nothing (iOS Safari's download
// sheet, in-app browsers) nothing throws, so the catch below never runs.
// On touch devices the selectable prompt is therefore always shown too.
function coarsePointer(): boolean {
  try {
    return window.matchMedia?.("(pointer: coarse)").matches ?? false;
  } catch {
    return false;
  }
}

function roomLabel(room: FeedbackRoomContext): string {
  const where = room.surface === "minimized" ? ", minimized" : "";
  return `${room.title ?? "Untitled room"} (${room.kind}${where})`;
}

function NoteRow({
  note,
  viewer,
  armed,
  onArm,
  onDelete,
}: {
  note: FeedbackNote;
  viewer: string;
  armed: boolean;
  onArm: () => void;
  onDelete: () => void;
}) {
  // When this row armed, for the double-click guard (isRepeatClick).
  const armedAt = useRef(0);
  return (
    <li className="rounded-lg border border-[#232723] bg-[#131613] p-2.5">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] leading-4">
            <time dateTime={note.createdAt} className="font-mono text-[#8b938b]">
              {formatNoteTime(note.createdAt)}
            </time>
            <span
              title={note.url}
              className="max-w-full truncate rounded-md border border-[#232723] px-1.5 font-mono text-[#c3cbc3]"
            >
              {note.path || "/"}
            </span>
            {note.room && (
              <span
                title={`Room id ${note.room.id}`}
                className={`max-w-full truncate rounded-md border px-1.5 ${
                  note.room.kind === "demo"
                    ? "border-amber-400/30 text-amber-200"
                    : "border-[#4ade80]/30 text-[#86efac]"
                }`}
              >
                {roomLabel(note.room)}
              </span>
            )}
            {note.demoOn && (
              <span className="rounded-md border border-amber-400/30 px-1.5 text-amber-200">
                demo on
              </span>
            )}
            {note.by && note.by !== viewer && (
              <span className="text-[#8b938b]">@{note.by}</span>
            )}
          </div>
          <p className="mt-1.5 whitespace-pre-wrap break-words text-[12.5px] leading-snug text-white">
            {note.text}
          </p>
        </div>
        {/* Two-step, inline: the viewer refuses window.confirm, and one stray
            tap must not lose a line an investor just said. */}
        <button
          type="button"
          onClick={(e) => {
            if (!armed) {
              armedAt.current = performance.now();
              onArm();
              return;
            }
            if (isRepeatClick(e, armedAt.current)) return;
            onDelete();
          }}
          aria-label={armed ? "Confirm delete note" : "Delete note"}
          title={armed ? "Click again to delete" : "Delete note"}
          className={`inline-flex h-7 shrink-0 items-center justify-center rounded-md transition ${
            armed
              ? "bg-rose-500/15 px-2 text-[11px] font-bold text-rose-300"
              : "w-7 text-[#8b938b] hover:bg-white/[0.06] hover:text-white"
          }`}
        >
          {armed ? "Delete?" : <Trash2 size={13} />}
        </button>
      </div>
    </li>
  );
}

function FeedbackPad({ username }: { username: string }) {
  const demoOn = useDemoMode();
  const notes = useFeedbackNotes();
  const room = useLiveRoom();
  const pathname = usePathname();

  // Mounted only on the client (see FeedbackPadHost), so storage is safe to
  // read in the initializer.
  const [draft, setDraft] = useState(() => readDraft());
  const [copied, setCopied] = useState(false);
  // copy / download: the browser refused (it threw). download-check: a touch
  // device, where a refused download is silent — shown alongside the file.
  const [fallback, setFallback] = useState<{
    text: string;
    reason: "copy" | "download" | "download-check";
  } | null>(null);
  const [clearArmed, setClearArmed] = useState(false);
  const clearArmedAt = useRef(0);
  const [armedDeleteId, setArmedDeleteId] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);
  useEffect(() => {
    if (!clearArmed) return;
    const t = window.setTimeout(() => setClearArmed(false), 5000);
    return () => window.clearTimeout(t);
  }, [clearArmed]);
  useEffect(() => {
    if (!armedDeleteId) return;
    const t = window.setTimeout(() => setArmedDeleteId(null), 3000);
    return () => window.clearTimeout(t);
  }, [armedDeleteId]);
  useEffect(() => {
    // Not for download-check: the file may well have saved, and focusing a
    // field right after the tap would scroll the sheet under the download
    // prompt for nothing.
    if (!fallback || fallback.reason === "download-check") return;
    fallbackRef.current?.focus();
    fallbackRef.current?.select();
  }, [fallback]);
  // The phone export box stays open while the session goes on; it must
  // follow the notes, or a copy taken from it later silently drops every
  // note added since the tap. Only download-check refreshes: it never takes
  // focus, so rebuilding it cannot pull focus off the composer.
  useEffect(() => {
    setFallback((f) =>
      f?.reason === "download-check" ? { ...f, text: compile(new Date()) } : f
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  const roomCtx: FeedbackRoomContext | null = room.roomId
    ? {
        id: room.roomId,
        title: room.meta?.title ?? null,
        kind: isDemoRoomId(room.roomId) ? "demo" : "real",
        surface: room.surface,
      }
    : null;
  const contextLine = [
    pathname || "/",
    roomCtx ? `Room: ${roomLabel(roomCtx)}` : "No room open",
    demoOn ? "Demo on" : "Demo off",
  ].join(" · ");

  const count = notes.length;
  const newestFirst = [...notes].reverse();
  const persisted = feedbackNotesPersisted();

  function save() {
    const text = draft.trim();
    if (!text) return;
    const loc = window.location;
    const note = addNote({
      url: `${loc.origin}${loc.pathname}${loc.search}`,
      path: loc.pathname,
      text,
      by: username,
      demoOn,
      room: roomCtx,
      viewport: { w: window.innerWidth, h: window.innerHeight },
    });
    if (!note) return;
    setDraft("");
    writeDraft("");
    textareaRef.current?.focus();
  }

  function compile(now: Date): string {
    return compileFeedbackPrompt(notes, {
      username,
      origin: window.location.origin,
      now,
    });
  }

  async function copy() {
    const text = compile(new Date());
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      setFallback(null);
      setCopied(true);
    } catch {
      // Permission denied, an insecure origin or an embedding frame. Show the
      // prompt selected instead, so a session's notes are never stranded.
      setFallback({ text, reason: "copy" });
    }
  }

  function download() {
    const now = new Date();
    const text = compile(now);
    try {
      const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = feedbackFileName(now);
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      // Revoking early cancels the download: iOS Safari fetches the blob only
      // after the viewer answers its "Download?" sheet, which can take a
      // while. 40 s is FileSaver.js's value.
      window.setTimeout(() => URL.revokeObjectURL(href), 40_000);
      if (coarsePointer()) setFallback({ text, reason: "download-check" });
    } catch {
      setFallback({ text, reason: "download" });
    }
  }

  return (
    <div
      data-feedback-pad=""
      role="dialog"
      aria-label="Beta feedback notes"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        // Kept inside the pad: an open room behind it has its own Esc handling.
        e.stopPropagation();
        if (clearArmed || armedDeleteId) {
          setClearArmed(false);
          setArmedDeleteId(null);
          return;
        }
        closeFeedbackPad();
      }}
      className="fixed inset-x-0 bottom-0 z-[210] flex max-h-[75dvh] flex-col overflow-hidden rounded-t-xl border border-b-0 border-[#232723] bg-[#0e100e] pb-[env(safe-area-inset-bottom)] text-white shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)] lg:inset-x-auto lg:bottom-auto lg:right-4 lg:top-[68px] lg:w-[380px] lg:max-h-[min(70vh,640px)] lg:rounded-xl lg:border-b lg:pb-0"
    >
      {/* Header */}
      <div className="flex shrink-0 items-center gap-2 border-b border-[#232723] px-3 py-2.5">
        <NotebookPen size={15} className="shrink-0 text-[#4ade80]" />
        <span className="min-w-0 truncate text-[13px] font-bold">
          Beta notes · {count}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {/* The switch reloads the page, so it says so here as well as in
              the header menu. It warns first when that reload would lose
              unsaved notes or close an open room (BetaDemoSwitch). */}
          <span className="text-[11px] font-semibold text-[#8b938b]">
            Demo <span className="font-normal text-[#5f675f]">· reloads page</span>
          </span>
          <BetaDemoSwitch on={demoOn} />
          <button
            type="button"
            onClick={closeFeedbackPad}
            aria-label="Close feedback notes"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#8b938b] transition hover:bg-white/[0.06] hover:text-white"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Body: the composer, then the list, scrolling together. */}
      <div className="min-h-0 flex-auto overflow-y-auto overscroll-contain px-3 py-3">
        {/* 16px on touch: iOS zooms the page into any smaller field. */}
        <textarea
          ref={textareaRef}
          autoFocus
          value={draft}
          maxLength={FEEDBACK_MAX_CHARS}
          onChange={(e) => {
            setDraft(e.target.value);
            writeDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              (e.metaKey || e.ctrlKey) &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              save();
            }
          }}
          placeholder="What just happened? Bug, confusion, idea…"
          rows={3}
          className="block w-full resize-none rounded-lg border border-[#232723] bg-[#161916] px-3 py-2 text-[16px] leading-snug text-white placeholder:text-[#5f675f] focus:border-[#4ade80]/50 focus:outline-none lg:text-[13px]"
        />
        <div className="mt-2 flex items-center gap-2">
          <p
            title={contextLine}
            className="min-w-0 flex-1 truncate text-[11px] text-[#8b938b]"
          >
            {contextLine}
          </p>
          <button
            type="button"
            onClick={save}
            disabled={!draft.trim()}
            className="inline-flex h-8 shrink-0 items-center rounded-lg bg-[#4ade80] px-3 text-[12px] font-extrabold text-[#0e100e] transition hover:bg-[#6ee7a0] disabled:pointer-events-none disabled:opacity-40"
          >
            Add note
          </button>
        </div>
        <p className="mt-1 text-[10.5px] text-[#5f675f]">
          ⌘/Ctrl + Enter adds · Alt+Shift+N opens and closes this pad
        </p>
        {!persisted && (
          <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-[11px] leading-snug text-amber-200">
            This browser is not saving notes (private mode or storage full).
            Copy or download them before you reload.
          </p>
        )}

        {count === 0 ? (
          <p className="mt-4 pb-1 text-center text-[12px] text-[#8b938b]">
            No notes yet. They stay in this browser until you copy, download or
            clear them.
          </p>
        ) : (
          <ul className="mt-3 space-y-2">
            {newestFirst.map((n) => (
              <NoteRow
                key={n.id}
                note={n}
                viewer={username}
                armed={armedDeleteId === n.id}
                onArm={() => setArmedDeleteId(n.id)}
                onDelete={() => {
                  deleteNote(n.id);
                  setArmedDeleteId(null);
                }}
              />
            ))}
          </ul>
        )}
      </div>

      {/* Footer: export + clear. */}
      <div className="shrink-0 border-t border-[#232723] px-3 py-2.5">
        {fallback && (
          <div className="mb-2">
            <div className="mb-1 flex items-start justify-between gap-2 text-[11px] leading-snug text-amber-200">
              <span>
                {fallback.reason === "download-check"
                  ? "If the file didn't save, the prompt is below — select and copy it."
                  : `${
                      fallback.reason === "copy"
                        ? "Clipboard is blocked here."
                        : "The download was blocked."
                    } The prompt is selected below: press ⌘C / Ctrl+C.`}
              </span>
              <button
                type="button"
                onClick={() => setFallback(null)}
                className="shrink-0 font-bold text-white hover:underline"
              >
                Done
              </button>
            </div>
            <textarea
              ref={fallbackRef}
              readOnly
              value={fallback.text}
              onFocus={(e) => e.currentTarget.select()}
              rows={5}
              aria-label="Compiled feedback prompt"
              className="block w-full resize-none rounded-lg border border-[#232723] bg-[#161916] px-2.5 py-2 font-mono text-[11px] leading-snug text-[#c3cbc3] focus:outline-none"
            />
          </div>
        )}
        {clearArmed ? (
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 text-[12px] font-semibold text-rose-300">
              Delete all {count} {count === 1 ? "note" : "notes"}? This cannot be undone.
            </span>
            <button type="button" onClick={() => setClearArmed(false)} className={BTN}>
              Keep
            </button>
            <button
              type="button"
              onClick={(e) => {
                if (isRepeatClick(e, clearArmedAt.current)) return;
                clearNotes();
                setClearArmed(false);
              }}
              className="inline-flex h-8 shrink-0 items-center rounded-lg bg-rose-500/20 px-2.5 text-[12px] font-bold text-rose-200 transition hover:bg-rose-500/30"
            >
              Clear all
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button type="button" onClick={copy} disabled={count === 0} className={BTN}>
              {copied ? (
                <Check size={13} className="text-[#4ade80]" />
              ) : (
                <ClipboardCopy size={13} />
              )}
              {copied ? "Copied" : "Copy prompt"}
            </button>
            <button type="button" onClick={download} disabled={count === 0} className={BTN}>
              <Download size={13} />
              Download .md
            </button>
            <button
              type="button"
              onClick={() => {
                clearArmedAt.current = performance.now();
                setClearArmed(true);
              }}
              disabled={count === 0}
              className="ml-auto inline-flex h-8 shrink-0 items-center rounded-lg px-2 text-[12px] font-bold text-[#8b938b] transition hover:text-rose-300 disabled:pointer-events-none disabled:opacity-40"
            >
              Clear all
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
