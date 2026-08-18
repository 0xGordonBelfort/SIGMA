"use client";

// ChatRoom — the shared Telegram-style room engine behind the Community
// (/c/[mint]) and Syndicate (/s/[id]) chat views. Bubble/composer grammar
// is the DM thread's (ConversationThread: green own-bubbles right, ink
// other-bubbles left, group sender labels, group-end timestamps), extended
// Telegram-ward with avatars beside other-senders' groups, an image/meme
// attachment, and message pinning with a collapsible pinned strip.
//
// Data is the demo layer (lib/chat/store): seeded deterministic history
// (demo/dev-gated) + the viewer's own messages and pin overrides in
// localStorage. The real room API replaces the store, not this component.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown, ImagePlus, Loader2, Pin, PinOff, Send, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/Avatar";
import {
  appendRoomMessage,
  loadRoomState,
  seedRoomHistory,
  setRoomPin,
  type ChatAuthorVM,
  type ChatMessageVM,
} from "@/lib/chat/store";

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

/* ── Bubbles (DM grammar) ─────────────────────────────────────────────── */
function TextBubble({ body, mine }: { body: string; mine: boolean }) {
  return (
    <div
      className={cn(
        "max-w-full rounded-2xl px-3.5 py-2 text-[14.5px] leading-snug shadow-sm",
        mine
          ? "rounded-br-md bg-green-500 text-black"
          : "rounded-bl-md bg-ink-800 text-white ring-1 ring-inset ring-white/[0.06]"
      )}
    >
      <p className="whitespace-pre-wrap break-words">{body}</p>
    </div>
  );
}

function ImageBubble({
  src,
  mine,
  onLoad,
}: {
  src: string;
  mine: boolean;
  /** Fires when the image decodes — the feed re-anchors if it was at the
   *  bottom (an <img> with no reserved height grows the scroller late). */
  onLoad?: () => void;
}) {
  return (
    <div
      className={cn(
        "max-w-[240px] overflow-hidden rounded-2xl shadow-sm ring-1 ring-inset ring-white/[0.08]",
        mine ? "rounded-br-md" : "rounded-bl-md"
      )}
    >
      {/* object-contain — a tall meme letterboxes instead of center-
          cropping (review 2026-08-18). */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt="Shared image"
        onLoad={onLoad}
        className="block max-h-[280px] max-w-full object-contain"
      />
    </div>
  );
}

/* ── One message row: avatar column · sender label · bubbles · pin ────── */
function MessageRow({
  m,
  newGroup,
  groupEnd,
  onTogglePin,
  onImageLoad,
}: {
  m: ChatMessageVM;
  newGroup: boolean;
  groupEnd: boolean;
  onTogglePin: (m: ChatMessageVM) => void;
  onImageLoad?: () => void;
}) {
  const mine = m.mine === true;
  return (
    <div
      className={cn(
        "group/msg flex flex-col",
        mine ? "items-end" : "items-start",
        newGroup ? "mt-3" : "mt-0.5"
      )}
    >
      <div className={cn("flex max-w-[80%] items-end gap-2", mine && "flex-row-reverse")}>
        {/* Telegram-style avatar beside other senders' groups (spacer keeps
            later bubbles in the group aligned). */}
        {!mine &&
          (newGroup ? (
            <Avatar
              src={m.avatarUrl}
              alt={m.displayName}
              size={26}
              className="mb-0.5 shrink-0 !rounded-lg"
            />
          ) : (
            <span className="w-[26px] shrink-0" aria-hidden />
          ))}
        <div className={cn("flex min-w-0 flex-col gap-1", mine ? "items-end" : "items-start")}>
          {!mine && newGroup && (
            <span className="px-1 text-[11px] font-bold text-ink-300">
              {m.displayName}
            </span>
          )}
          {m.imageUrl && <ImageBubble src={m.imageUrl} mine={mine} onLoad={onImageLoad} />}
          {m.text.trim() !== "" && <TextBubble body={m.text} mine={mine} />}
        </div>
        {/* Hover pin toggle — ghost chip, outside the bubble. */}
        <button
          type="button"
          onClick={() => onTogglePin(m)}
          aria-label={m.pinned ? "Unpin message" : "Pin message"}
          title={m.pinned ? "Unpin" : "Pin"}
          className={cn(
            "mb-1 grid h-6 w-6 shrink-0 place-items-center rounded-[7px] text-ink-500 opacity-0 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover/msg:opacity-100 [@media(hover:none)]:opacity-60",
            m.pinned && "text-green-300 opacity-100"
          )}
        >
          {m.pinned ? <PinOff size={12} /> : <Pin size={12} />}
        </button>
      </div>
      {groupEnd && (
        <span className={cn("mt-1 px-1 text-[10.5px] font-medium text-ink-400", !mine && "pl-[42px]")}>
          {formatTime(m.ts)}
        </span>
      )}
    </div>
  );
}

/* ── The room ─────────────────────────────────────────────────────────── */
export function ChatRoom({
  roomKey,
  roomName,
  cast,
  composerDisabled = false,
  composerHint,
}: {
  /** Stable id — storage + seed key (e.g. `c-<mint>` / `s-<syndicate id>`). */
  roomKey: string;
  roomName: string;
  /** Seeded speakers; cast[0] is the room's founder/creator voice. */
  cast: ChatAuthorVM[];
  /** Read-only mode (e.g. viewer lost the gate but may still read). */
  composerDisabled?: boolean;
  composerHint?: ReactNode;
}) {
  // Hydrate AFTER mount: seeded history derives timestamps from `now` and
  // local messages come from localStorage — both diverge SSR vs client.
  const [messages, setMessages] = useState<ChatMessageVM[] | null>(null);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const now = Date.now();
    const seeded = seedRoomHistory(roomKey, roomName, cast, now);
    const local = loadRoomState(roomKey);
    const merged = [...seeded, ...local.messages]
      .map((m) =>
        local.pins[m.id] !== undefined ? { ...m, pinned: local.pins[m.id] } : m
      )
      .sort((a, b) => a.ts - b.ts);
    setMessages(merged);
    // The cast is stable per room; roomKey identifies the room.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomKey]);

  const scrollToBottom = useCallback((behavior: ScrollBehavior) => {
    const el = scrollRef.current;
    if (!el) return;
    // Hidden documents suspend smooth-scroll animations entirely (the
    // scroll never happens) — a message sent from a background tab must
    // still anchor, so fall back to an instant jump.
    const effective =
      behavior === "smooth" && document.visibilityState !== "visible"
        ? "auto"
        : behavior;
    el.scrollTo({ top: el.scrollHeight, behavior: effective });
  }, []);
  const isNearBottom = useCallback((slack = 48) => {
    const el = scrollRef.current;
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < slack;
  }, []);

  // Autoscroll on APPEND only — a pin toggle re-maps the array but must
  // never yank a reader who scrolled up into the history (review
  // 2026-08-18). Instant on first paint, smooth after.
  const lastIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!messages || messages.length === 0) return;
    const lastId = messages[messages.length - 1].id;
    if (lastIdRef.current === lastId) return;
    const first = lastIdRef.current === null;
    lastIdRef.current = lastId;
    scrollToBottom(first ? "auto" : "smooth");
  }, [messages, scrollToBottom]);

  // A late-decoding image grows the scroller after the append-scroll ran —
  // re-anchor if the feed is within an image-height of the bottom.
  const onImageLoad = useCallback(() => {
    if (isNearBottom(340)) scrollToBottom("auto");
  }, [isNearBottom, scrollToBottom]);

  const pinned = useMemo(
    () => (messages ?? []).filter((m) => m.pinned),
    [messages]
  );

  // post() never touches the draft — callers own it. The submit handler
  // clears what it sent; attachMeme snapshots the caption at upload START
  // so text typed during the upload is a NEW draft and survives (review
  // 2026-08-18: the old shared send() wiped it and duplicated captions).
  const post = useCallback(
    (text: string, imageUrl?: string) => {
      const body = text.trim();
      if (body === "" && !imageUrl) return;
      const msg: ChatMessageVM = {
        id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        handle: "you",
        displayName: "You",
        avatarUrl: null,
        text: body,
        imageUrl: imageUrl ?? null,
        ts: Date.now(),
        mine: true,
      };
      appendRoomMessage(roomKey, msg);
      setMessages((prev) => [...(prev ?? []), msg]);
    },
    [roomKey]
  );

  const togglePin = useCallback(
    (m: ChatMessageVM) => {
      const next = !m.pinned;
      setRoomPin(roomKey, m.id, next);
      setMessages((prev) =>
        (prev ?? []).map((x) => (x.id === m.id ? { ...x, pinned: next } : x))
      );
    },
    [roomKey]
  );

  async function attachMeme(file: File) {
    if (!file.type.startsWith("image/")) {
      setError("Images only (.jpg, .png, .gif).");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError("Image must be under 8MB.");
      return;
    }
    setError(null);
    // Snapshot the caption NOW: the image posts with the text that was in
    // the box when it was picked, and anything typed while the upload runs
    // is a fresh draft that survives.
    const caption = draft;
    setDraft("");
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/upload/chat-media", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // No session (e.g. the dev bench) — fall back to a local object
        // URL so the meme flow still demos; it lives for this page load
        // only (loadRoomState expires stored blob: URLs honestly).
        if (res.status === 401) {
          post(caption, URL.createObjectURL(file));
          return;
        }
        throw new Error(data.message ?? data.error ?? "Upload failed.");
      }
      post(caption, data.publicUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
      // Give the caption back rather than eat it — unless the user has
      // already typed something new.
      if (caption) setDraft((d) => (d === "" ? caption : d));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── Pinned strip (Telegram-style): latest pin + count, expandable ── */}
      {pinned.length > 0 && (
        <div className="border-b border-ink-800 bg-ink-900/70 backdrop-blur-sm">
          <button
            type="button"
            onClick={() => {
              const wasAtBottom = isNearBottom();
              setPinsOpen((v) => !v);
              // The strip grows/shrinks the feed's scrollport — keep a
              // bottom-anchored reader anchored (review 2026-08-18).
              if (wasAtBottom)
                requestAnimationFrame(() => scrollToBottom("auto"));
            }}
            aria-expanded={pinsOpen}
            className="flex w-full items-center gap-2.5 px-4 py-2 text-left transition-colors hover:bg-white/[0.03]"
          >
            <Pin size={14} className="shrink-0 text-green-300" />
            <span className="min-w-0 flex-1">
              <span className="block text-[10.5px] font-bold uppercase tracking-[0.12em] text-green-300/90">
                Pinned{pinned.length > 1 ? ` · ${pinned.length}` : ""}
              </span>
              <span className="block truncate text-[12.5px] text-ink-200">
                {pinned[pinned.length - 1].imageUrl && !pinned[pinned.length - 1].text
                  ? "📷 Image"
                  : pinned[pinned.length - 1].text}
              </span>
            </span>
            <ChevronDown
              size={15}
              className={cn(
                "shrink-0 text-ink-400 transition-transform",
                pinsOpen && "rotate-180"
              )}
            />
          </button>
          {pinsOpen && (
            <ul className="max-h-[200px] overflow-y-auto border-t border-ink-800/70 px-2 py-1.5">
              {pinned.map((m) => (
                <li
                  key={m.id}
                  className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-white/[0.03]"
                >
                  <Avatar
                    src={m.avatarUrl}
                    alt={m.displayName}
                    size={22}
                    className="shrink-0 !rounded-md"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[11px] font-bold text-ink-300">
                      {m.displayName}
                    </span>
                    <span className="block truncate text-[12.5px] text-ink-200">
                      {m.imageUrl && !m.text ? "📷 Image" : m.text}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => togglePin(m)}
                    aria-label="Unpin message"
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-[7px] text-ink-500 transition hover:bg-white/10 hover:text-white"
                  >
                    <X size={12} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* ── Feed ── */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
        {messages === null ? (
          <div className="flex justify-center pt-10">
            <Loader2 size={18} className="animate-spin text-ink-400" />
          </div>
        ) : messages.length === 0 ? (
          <div className="pt-10 text-center text-sm text-ink-500">
            No messages yet — say gm.
          </div>
        ) : (
          <div className="flex flex-col">
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const next = messages[i + 1];
              const newGroup =
                !prev ||
                prev.handle !== m.handle ||
                m.ts - prev.ts > 5 * 60_000;
              const groupEnd =
                !next ||
                next.handle !== m.handle ||
                next.ts - m.ts > 5 * 60_000;
              return (
                <MessageRow
                  key={m.id}
                  m={m}
                  newGroup={newGroup}
                  groupEnd={groupEnd}
                  onTogglePin={togglePin}
                  onImageLoad={onImageLoad}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* ── Composer (DM grammar + meme attach) ── */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim() === "") return;
          post(draft);
          setDraft("");
        }}
        className="flex flex-col gap-2 border-t border-ink-800 bg-ink-900 p-3"
      >
        {error && (
          <p role="alert" className="text-[12.5px] text-red-400">
            {error}
          </p>
        )}
        {composerHint}
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void attachMeme(f);
              e.currentTarget.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={composerDisabled || uploading}
            aria-label="Send an image"
            title="Send a meme"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? (
              <Loader2 size={17} className="animate-spin" />
            ) : (
              <ImagePlus size={17} />
            )}
          </button>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={composerDisabled ? "Read-only" : `Message ${roomName}…`}
            aria-label={`Message ${roomName}`}
            disabled={composerDisabled}
            className="h-11 flex-1 rounded-full border border-ink-700 bg-ink-800 px-4 text-[14px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={composerDisabled || draft.trim() === ""}
            aria-label="Send message"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-green-500 text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
          >
            <Send size={16} />
          </button>
        </div>
      </form>
    </div>
  );
}
