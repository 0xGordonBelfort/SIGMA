"use client";

// ChatRoom — the shared Telegram-style room engine behind the Community
// (/c/[mint]) and Syndicate (/s/[id]) chat views. Bubble grammar is the
// DM thread's (ConversationThread), extended Telegram-ward per the
// founder's refinement pass (2026-08-18):
//   • the content column is CAPPED (~40% narrower than the old full-bleed
//     feed) and centered, over a full-bleed space-doodle wallpaper in the
//     house green at ~20% opacity;
//   • the composer is a compact centered RECTANGLE (rounded-xl, h-9) with
//     a paperclip attach menu (Photo / GIF) on the left;
//   • the pinned bar shows ONE pinned message at a time, Telegram-exact:
//     clicking scrolls the feed to that message (with a highlight flash)
//     and cycles to the next pin.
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
import {
  Clapperboard,
  ImagePlus,
  Loader2,
  Paperclip,
  Pin,
  PinOff,
  Send,
} from "lucide-react";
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

/** The composer's centered cap — the ONE band that stays narrow
 *  (founder 2026-08-18: the chat area runs full width, the message bar
 *  does not). */
const COMPOSER_COLUMN = "mx-auto w-full max-w-[560px]";

/* ── Space wallpaper — hand-drawn doodle tile (stars, moon, rocket,
      planet) stroked in the house green at ~0.2 alpha. Encoded once;
      repeats behind the feed at full bleed. ── */
const SPACE_TILE_SVG = `<svg xmlns='http://www.w3.org/2000/svg' width='260' height='260' viewBox='0 0 260 260'>
<g fill='none' stroke='rgba(74,222,128,0.20)' stroke-width='1.5' stroke-linecap='round'>
<circle cx='36' cy='40' r='1.6' fill='rgba(74,222,128,0.20)' stroke='none'/>
<circle cx='214' cy='26' r='1.3' fill='rgba(74,222,128,0.18)' stroke='none'/>
<circle cx='120' cy='94' r='1.4' fill='rgba(74,222,128,0.16)' stroke='none'/>
<circle cx='190' cy='170' r='1.6' fill='rgba(74,222,128,0.20)' stroke='none'/>
<circle cx='58' cy='210' r='1.3' fill='rgba(74,222,128,0.18)' stroke='none'/>
<path d='M84 22 l0 8 M80 26 l8 0'/>
<path d='M236 120 l0 7 M232.5 123.5 l7 0'/>
<path d='M20 150 l0 6 M17 153 l6 0'/>
<path d='M150 236 l0 8 M146 240 l8 0'/>
<path d='M172 60 a13 13 0 1 0 10 21 a10 10 0 0 1 -10 -21'/>
<circle cx='60' cy='110' r='11'/>
<ellipse cx='60' cy='110' rx='19' ry='5' transform='rotate(-18 60 110)'/>
<g transform='rotate(38 210 214)'>
<path d='M210 200 q6 8 0 22 q-6 -14 0 -22'/>
<path d='M206 216 l-5 6 M214 216 l5 6'/>
<path d='M210 224 l0 6'/>
</g>
<path d='M96 176 q4 -8 12 -8 q2 -6 9 -6 q7 0 9 6 q8 1 8 8 l-38 0 q0 0 0 0' opacity='0.5'/>
</g>
</svg>`;
const SPACE_TILE_URI = `url("data:image/svg+xml,${encodeURIComponent(SPACE_TILE_SVG)}")`;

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
      {/* object-contain — a tall meme letterboxes instead of cropping. */}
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

/* ── One message row ──────────────────────────────────────────────────── */
function MessageRow({
  m,
  newGroup,
  groupEnd,
  highlighted,
  onTogglePin,
  onImageLoad,
}: {
  m: ChatMessageVM;
  newGroup: boolean;
  groupEnd: boolean;
  /** Flash target of a pinned-bar jump. */
  highlighted: boolean;
  onTogglePin: (m: ChatMessageVM) => void;
  onImageLoad?: () => void;
}) {
  const mine = m.mine === true;
  if (m.system) {
    return (
      <div data-msgid={m.id} className="my-3 flex justify-center">
        <span className="rounded-full bg-green-500/10 px-3 py-1 text-[11px] font-bold text-green-300 ring-1 ring-inset ring-green-400/25">
          {m.text}
        </span>
      </div>
    );
  }
  return (
    <div
      data-msgid={m.id}
      className={cn(
        "group/msg flex flex-col rounded-xl px-1.5 transition-colors duration-500",
        mine ? "items-end" : "items-start",
        newGroup ? "mt-3" : "mt-0.5",
        highlighted && "bg-green-500/10"
      )}
    >
      <div className={cn("flex max-w-[80%] items-end gap-2", mine && "flex-row-reverse")}>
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
  viewerHandle,
  joinGate,
}: {
  /** Stable id — storage + seed key (e.g. `c-<mint>` / `s-<syndicate id>`). */
  roomKey: string;
  roomName: string;
  /** Seeded speakers; cast[0] is the room's founder/creator voice. */
  cast: ChatAuthorVM[];
  composerDisabled?: boolean;
  composerHint?: ReactNode;
  /** The viewer's @handle for system announcements (null → "you"). */
  viewerHandle?: string | null;
  /** Founder 2026-08-18 (open communities): typing is LOCKED until the
   *  viewer joins — the composer shifts left and a long rounded-rectangle
   *  Join button sits beside it. onJoin resolves true on success, which
   *  posts the "@user just joined the chat" announcement. */
  joinGate?: {
    joined: boolean;
    busy?: boolean;
    onJoin: () => Promise<boolean>;
  };
}) {
  const [messages, setMessages] = useState<ChatMessageVM[] | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState(0);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hydrate AFTER mount: seeded history derives timestamps from `now` and
  // local messages come from localStorage — both diverge SSR vs client.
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
    // Hidden documents suspend smooth-scroll animations entirely — a
    // message sent from a background tab must still anchor.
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
  // never yank a reader who scrolled up into the history.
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
  // Keep the cycling pointer valid as pins come and go.
  useEffect(() => {
    if (pinnedIdx >= pinned.length) setPinnedIdx(0);
  }, [pinned.length, pinnedIdx]);

  /** Telegram behavior: the bar shows ONE pin; clicking scrolls the feed
   *  to that message (highlight flash) and advances to the next pin. */
  const jumpToPinned = useCallback(() => {
    if (pinned.length === 0) return;
    const target = pinned[Math.min(pinnedIdx, pinned.length - 1)];
    const el = scrollRef.current?.querySelector(
      `[data-msgid="${CSS.escape(target.id)}"]`
    );
    el?.scrollIntoView({
      block: "center",
      behavior: document.visibilityState === "visible" ? "smooth" : "auto",
    });
    setHighlightId(target.id);
    if (highlightTimer.current) clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlightId(null), 1400);
    setPinnedIdx((i) => (i + 1) % pinned.length);
  }, [pinned, pinnedIdx]);
  useEffect(
    () => () => {
      if (highlightTimer.current) clearTimeout(highlightTimer.current);
    },
    []
  );

  // post() never touches the draft — callers own it (caption snapshot
  // semantics for uploads).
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
    // Snapshot the caption NOW — anything typed while the upload runs is a
    // fresh draft that survives.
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
        // No session (dev bench) — page-lifetime object URL fallback
        // (loadRoomState expires stored blob: URLs honestly).
        if (res.status === 401) {
          post(caption, URL.createObjectURL(file));
          return;
        }
        throw new Error(data.message ?? data.error ?? "Upload failed.");
      }
      post(caption, data.publicUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
      if (caption) setDraft((d) => (d === "" ? caption : d));
    } finally {
      setUploading(false);
    }
  }

  const locked = joinGate != null && !joinGate.joined;
  const handleJoin = async () => {
    if (!joinGate || joinGate.busy) return;
    const ok = await joinGate.onJoin();
    if (!ok) return;
    // Rosebot-style welcome: announce the join in the room.
    post_system(`@${viewerHandle ?? "you"} just joined the chat`);
  };
  const post_system = (text: string) => {
    const msg: ChatMessageVM = {
      id: `local-sys-${Date.now().toString(36)}`,
      handle: "system",
      displayName: "System",
      avatarUrl: null,
      text,
      ts: Date.now(),
      mine: false,
      system: true,
    };
    appendRoomMessage(roomKey, msg);
    setMessages((prev) => [...(prev ?? []), msg]);
  };

  const pickFile = (accept: string) => {
    const input = fileRef.current;
    if (!input) return;
    input.accept = accept;
    setAttachOpen(false);
    input.click();
  };

  const currentPin =
    pinned.length > 0 ? pinned[Math.min(pinnedIdx, pinned.length - 1)] : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* ── Pinned bar — ONE message, Telegram-exact: click = jump + cycle. ── */}
      {currentPin && (
        <div className="px-3 pt-2">
          <button
            type="button"
            onClick={jumpToPinned}
            aria-label={`Pinned message ${Math.min(pinnedIdx, pinned.length - 1) + 1} of ${pinned.length} — jump to it`}
            className="flex w-full items-center gap-2.5 rounded-xl border border-ink-700/70 bg-ink-900/80 px-4 py-2 text-left backdrop-blur-sm transition-colors hover:bg-ink-900"
          >
            {/* Telegram's little segment stack: one notch per pin. */}
            <span className="flex shrink-0 flex-col gap-[2px]" aria-hidden>
              {(pinned.length > 3 ? [0, 1, 2] : pinned.map((_, i) => i)).map(
                (i) => (
                  <span
                    key={i}
                    className={cn(
                      "w-[3px] rounded-full",
                      pinned.length > 3 ? "h-2" : "h-3",
                      i === Math.min(pinnedIdx, pinned.length - 1) % 3
                        ? "bg-green-400"
                        : "bg-green-400/30"
                    )}
                  />
                )
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[10.5px] font-bold uppercase tracking-[0.12em] text-green-300/90">
                Pinned{pinned.length > 1 ? ` ${Math.min(pinnedIdx, pinned.length - 1) + 1}/${pinned.length}` : ""}
                <span className="ml-1.5 normal-case tracking-normal text-ink-500">
                  {currentPin.displayName}
                </span>
              </span>
              <span className="block truncate text-[12.5px] text-ink-200">
                {currentPin.imageUrl && !currentPin.text
                  ? "📷 Image"
                  : currentPin.text}
              </span>
            </span>
            <Pin size={14} className="shrink-0 text-green-300" />
          </button>
        </div>
      )}

      {/* ── Feed — full-bleed space wallpaper, narrow content column. ── */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 py-4"
        style={{ backgroundImage: SPACE_TILE_URI, backgroundSize: "260px 260px" }}
      >
        {messages === null ? (
          <div className="flex justify-center pt-10">
            <Loader2 size={18} className="animate-spin text-ink-400" />
          </div>
        ) : messages.length === 0 ? (
          <div className="pt-10 text-center text-sm text-ink-500">
            No messages yet — say gm.
          </div>
        ) : (
          <div className="flex w-full flex-col">
            {messages.map((m, i) => {
              const prev = messages[i - 1];
              const next = messages[i + 1];
              const newGroup =
                !prev || prev.handle !== m.handle || m.ts - prev.ts > 5 * 60_000;
              const groupEnd =
                !next || next.handle !== m.handle || next.ts - m.ts > 5 * 60_000;
              return (
                <MessageRow
                  key={m.id}
                  m={m}
                  newGroup={newGroup}
                  groupEnd={groupEnd}
                  highlighted={highlightId === m.id}
                  onTogglePin={togglePin}
                  onImageLoad={onImageLoad}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* ── Composer — compact centered rectangle + paperclip attach menu. ── */}
      <div className="border-t border-ink-800 bg-ink-900 p-2.5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim() === "") return;
            post(draft);
            setDraft("");
          }}
          className={cn("flex flex-col gap-1.5", COMPOSER_COLUMN)}
        >
          {error && (
            <p role="alert" className="text-[12.5px] text-red-400">
              {error}
            </p>
          )}
          {composerHint}
          <div className="relative flex items-center gap-1.5">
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
            {/* Attach menu — paperclip, opens Photo / GIF options. */}
            {attachOpen && (
              <>
                <button
                  type="button"
                  aria-label="Close attachment menu"
                  onClick={() => setAttachOpen(false)}
                  className="fixed inset-0 z-10 cursor-default"
                  tabIndex={-1}
                />
                <div
                  role="menu"
                  aria-label="Attachment options"
                  className="absolute bottom-11 left-0 z-20 w-[150px] overflow-hidden rounded-xl border border-ink-600 bg-ink-800 py-1 shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => pickFile("image/*")}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-white transition hover:bg-white/[0.06]"
                  >
                    <ImagePlus size={15} className="text-green-300" /> Photo
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => pickFile("image/gif")}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-[13px] font-semibold text-white transition hover:bg-white/[0.06]"
                  >
                    <Clapperboard size={15} className="text-green-300" /> GIF
                  </button>
                </div>
              </>
            )}
            <button
              type="button"
              onClick={() => setAttachOpen((v) => !v)}
              disabled={composerDisabled || locked || uploading}
              aria-expanded={attachOpen}
              aria-label="Add an attachment"
              title="Attach"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-300 transition hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {uploading ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Paperclip size={16} />
              )}
            </button>
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={
                locked
                  ? `Join to chat in ${roomName}`
                  : composerDisabled
                    ? "Read-only"
                    : `Message ${roomName}…`
              }
              aria-label={`Message ${roomName}`}
              disabled={composerDisabled || locked}
              className="h-9 min-w-0 flex-1 rounded-xl border border-ink-700 bg-ink-800 px-3.5 text-[13.5px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none disabled:opacity-60"
            />
            {locked ? (
              <button
                type="button"
                onClick={() => void handleJoin()}
                disabled={joinGate?.busy}
                aria-label={`Join ${roomName}`}
                className="flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-green-500 px-8 text-[13px] font-bold text-black transition hover:bg-green-400 active:scale-[0.98] disabled:opacity-60"
              >
                {joinGate?.busy ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  "Join"
                )}
              </button>
            ) : (
              <button
                type="submit"
                disabled={composerDisabled || draft.trim() === ""}
                aria-label="Send message"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-green-500 text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
              >
                <Send size={15} />
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
