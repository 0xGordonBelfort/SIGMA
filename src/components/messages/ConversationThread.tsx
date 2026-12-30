"use client";

// Single DM thread — fetches messages, subscribes to Supabase Realtime
// for new messages, renders + composer.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { phoneLayoutNow } from "@/components/feed/home/usePhoneLayout";
import {
  ArrowLeft,
  Loader2,
  LogOut,
  MoreHorizontal,
  Pin,
  PinOff,
  Reply,
  Send,
  SmilePlus,
  Trash2,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useDemoMode } from "@/components/beta/DemoModeContext";
// Thread fixtures for the viewer's demo switch — [] for every id with it off.
import { demoThreadMessages } from "@/lib/demoMessages";
import { Avatar } from "@/components/ui/Avatar";
import { BadgeRow, UserBadge } from "@/components/org/BadgeIcon";
import { SigmaMark } from "@/components/ui/SigmaMark";
import { cn } from "@/lib/utils";
import type { DMAttachment } from "@/lib/dmAttachment";
import { takePendingShare } from "@/lib/pendingShare";
import { GroupMembersModal } from "./GroupMembersModal";
import {
  MENU_ITEM_CLASS,
  MENU_PANEL_CLASS,
  PopupBackdrop,
  ReactionChips,
  ReactionPicker,
  ReplyQuote,
  useDropPosition,
} from "@/components/chat/MessagePrimitives";
import type { DmReactionSummary, DmReplyQuote } from "@/lib/messages/shapeDm";

interface Message {
  id: string;
  body: string;
  attachment?: DMAttachment | null;
  createdAt: string;
  sender: {
    id: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  /** Optimistic (not yet server-confirmed) — rendered dimmed. */
  pending?: boolean;
  // Telegram-style menu (beta item 2) — GET /api/conversations/[id]/messages
  // shapes these; a fixture thread leaves them unset.
  replyToId?: string | null;
  replyTo?: DmReplyQuote | null;
  pinnedAt?: string | null;
  deleted?: boolean;
  reactions?: DmReactionSummary[];
}

/** Which popup a row has open — one row at a time, like the room chat. */
type OpenMenu = { id: string; kind: "actions" | "emoji" } | null;

/** Why a pin / delete / reaction was refused, in the user's terms. Mirrors
 *  the PATCH and reactions routes exactly. */
function actionFailureMessage(status: number, code?: string): string {
  if (status === 429) return "Slow down — try again in a moment.";
  if (status === 403) return code === "NOT_SENDER" ? "Only the sender can delete a message." : "You can't do that in this conversation.";
  if (status === 409) return "That message was deleted.";
  if (status === 404) return "That message is gone.";
  if (status === 401) return "You're signed out. Reload and sign in.";
  return "Couldn't do that. Try again.";
}

interface Other {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  badges?: UserBadge[];
}

/** Page size of GET /api/conversations/[id]/messages (its default take). */
const DM_PAGE_SIZE = 50;

/** Stable default for `others`: a fresh `[]` per render would re-run the
 *  roster-sync effect every render (setMembers → render → new [] → …). */
const NO_OTHERS: Other[] = [];

/** Why a send was refused, in the user's terms. Mirrors the branches of
 *  POST /api/conversations/[id]/messages exactly. */
function sendFailureMessage(status: number, code?: string): string {
  if (status === 429) return "Slow down — try again in a moment.";
  if (status === 403) {
    return code === "BLOCKED"
      ? "You can't message this person."
      : "You can't send messages in this conversation.";
  }
  if (status === 401) return "You're signed out. Reload and sign in to send.";
  if (status === 400) return "That message couldn't be sent as written.";
  return "Couldn't send that message. Try again.";
}

interface Props {
  conversationId: string;
  currentUserId: string;
  initialOther: Other | null;
  isGroup?: boolean;
  title?: string | null;
  /** All non-viewer participants (groups have several). */
  others?: Other[];
}

export function ConversationThread({
  conversationId,
  currentUserId,
  initialOther,
  isGroup = false,
  title = null,
  others = NO_OTHERS,
}: Props) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  // A failed initial load is NOT an empty thread — without this the
  // skeleton span forever on any network/API failure.
  const [loadError, setLoadError] = useState(false);
  // A REFUSED send is not the same failure as a failed initial load, and it
  // used to be silent: the optimistic bubble vanished and the draft came back
  // with no reason given, so the tester retried straight into the limiter.
  // Same inline role="alert" grammar as UserSearch.startDm /
  // NewMessageModal.openDM / ProfileHeader.handleMessage.
  const [sendError, setSendError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [sending, setSending] = useState(false);
  // Older-history pagination — the API caps each page at 50 (its default
  // take) and supports ?cursor=<createdAt>; scrolling to the top pulls
  // the next page and prepends it.
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  // A shared card staged from the Share sheet — pre-loaded in the composer,
  // ready to send (with an optional typed note).
  const [pendingCard, setPendingCard] = useState<DMAttachment | null>(null);
  // The group roster, live. `others` is the server's snapshot at page load;
  // adding people (GroupMembersModal → POST …/participants) and the
  // members_changed tick on `dm:{id}` both replace it, so the header count
  // and the member list never wait for a reload (beta item 1).
  const [members, setMembers] = useState<Other[]>(others);
  useEffect(() => setMembers(others), [others]);
  const [membersOpen, setMembersOpen] = useState(false);
  // Message menu state (beta item 2): the reply the composer is quoting, the
  // one open popup, a delete armed for its confirming tap, and the last
  // refused action's reason (shown in the composer like a refused send).
  const [replyTarget, setReplyTarget] = useState<Message | null>(null);
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [deleteArmed, setDeleteArmed] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pinIdx, setPinIdx] = useState(0);
  const supabase = createClient();
  const scrollRef = useRef<HTMLDivElement>(null);
  // Synchronous in-flight guard + monotonic counter — immune to the async
  // `sending` state so a rapid double-submit can't pass the guard twice or
  // mint a colliding temp id (Date.now() can repeat within a millisecond).
  const inFlightRef = useRef(false);
  const tempSeq = useRef(0);
  // Set when a state update PREPENDS older history, so the auto-scroll
  // effect below skips its jump-to-bottom for that render.
  const prependingRef = useRef(false);
  /** Mirror of `messages` for the realtime handler. The subscription is
   *  registered once per conversation, so reading the `messages` state
   *  directly inside it would capture the array as it was at subscribe time
   *  and re-fetch a message the thread already has on every tick. */
  const messagesRef = useRef<Message[]>([]);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  // Synchronous guard for the scroll-top fetch (scroll events fire far
  // faster than React re-renders the async loadingOlder state).
  const loadingOlderRef = useRef(false);

  // THE VIEWER'S DEMO SWITCH ONLY: a fixture thread has no rows in the
  // database (it is not a real Conversation), so it serves its own history
  // and echoes sends locally instead of calling the API — which would 404
  // and leave the founder looking at "Couldn't load this conversation"
  // mid-demo. demoThreadMessages() returns [] for every id with the switch
  // off, so `isDemoThread` is false then and nothing below changes.
  const demo = useDemoMode();
  const demoSeed = useMemo(
    () => demoThreadMessages(conversationId, currentUserId, demo),
    [conversationId, currentUserId, demo]
  );
  const isDemoThread = demoSeed.length > 0;

  // Pick up a card handed off from the Share sheet (one-shot).
  useEffect(() => {
    const p = takePendingShare();
    if (p?.attachment) {
      setPendingCard(p.attachment);
      if (p.text) setDraft(p.text);
    }
  }, []);

  // Initial fetch
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    if (isDemoThread) {
      setMessages(demoSeed);
      setHasMore(false);
      setLoading(false);
      return;
    }
    fetch(`/api/conversations/${conversationId}/messages`)
      .then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((d) => {
        if (cancelled) return;
        const rows: Message[] = d.messages ?? [];
        setMessages(rows);
        // The API serves its default 50-message page — a full page means
        // older history (probably) exists above it.
        setHasMore(rows.length >= DM_PAGE_SIZE);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, reloadKey, isDemoThread, demoSeed]);

  /** Pull the page BEFORE the oldest loaded message and prepend it,
   *  keeping the viewport anchored on the row the user was looking at. */
  async function loadOlder() {
    const el = scrollRef.current;
    const oldest = messages.find((m) => !m.pending);
    // A fixture thread ships its whole history up front (hasMore is false
    // too — this is belt and braces so no scroll can reach the API).
    if (isDemoThread) return;
    if (!oldest || loadingOlderRef.current || !hasMore) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const res = await fetch(
        `/api/conversations/${conversationId}/messages?cursor=${encodeURIComponent(
          oldest.createdAt
        )}`
      );
      if (!res.ok) return;
      const d = await res.json();
      const older: Message[] = d.messages ?? [];
      if (older.length < DM_PAGE_SIZE) setHasMore(false);
      if (older.length === 0) return;
      const prevHeight = el?.scrollHeight ?? 0;
      const prevTop = el?.scrollTop ?? 0;
      prependingRef.current = true;
      setMessages((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...older.filter((x) => !seen.has(x.id)), ...prev];
      });
      // Re-anchor after React paints the taller list.
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - prevHeight + prevTop;
      });
    } catch {
      /* leave hasMore as-is — the next scroll-up retries */
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }

  // Realtime subscription
  useEffect(() => {
    // No realtime channel for a fixture thread — there is no server-side
    // conversation to broadcast on.
    if (isDemoThread) return;
    const channel = supabase
      .channel(`dm:${conversationId}`)
      .on("broadcast", { event: "message" }, (payload) => {
        // The channel carries a SIGNAL, never content — `dm:{id}` is public
        // until the RLS work lands, so the body and attachment are no longer
        // put on it (see docs/realtime-channel-privacy.md). Validate the tick
        // and pull the real message over the authenticated, participant-gated
        // route instead.
        const sig = payload.payload as { type?: string; messageId?: string };
        if (sig?.type === "message_updated" && typeof sig.messageId === "string") {
          // Pin / unpin / delete / reaction: the channel carries the id only;
          // the shaped message comes over the authed, participant-gated GET.
          // A message outside the loaded pages is ignored — it will arrive
          // in its final state when its page loads.
          const mid = sig.messageId;
          if (!messagesRef.current.some((x) => x.id === mid)) return;
          void fetch(`/api/conversations/${conversationId}/messages/${mid}`, { credentials: "same-origin" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { message?: Message } | null) => {
              const next = d?.message;
              if (!next) return;
              setMessages((prev) =>
                prev.map((x) => {
                  if (x.id === next.id) return next;
                  // A deleted parent: the replies quoting it read
                  // "unavailable" now, as the server shapes them on reload.
                  if (next.deleted && x.replyTo && x.replyTo.id === next.id && !x.replyTo.unavailable) {
                    return { ...x, replyTo: { ...x.replyTo, text: "", unavailable: true } };
                  }
                  return x;
                })
              );
            })
            .catch(() => {
              // A missed update tick: the message arrives in its final state
              // when its page next loads.
            });
          return;
        }
        if (sig?.type === "members_changed") {
          // Roster tick: re-read the participants over the cookie-authed,
          // participant-gated GET (the channel never carries who was added).
          // ?peek=1: a roster read, not the viewer opening the thread — it
          // marks nothing read and clears no bell.
          void fetch(`/api/conversations/${conversationId}?peek=1`, { credentials: "same-origin" })
            .then((r) => (r.ok ? r.json() : null))
            .then((d: { conversation?: { others?: Other[] } } | null) => {
              if (Array.isArray(d?.conversation?.others)) setMembers(d.conversation.others);
            })
            .catch(() => {
              // A missed roster tick: the members list catches up on the next
              // one, or on reload.
            });
          return;
        }
        if (sig?.type !== "new_message" || typeof sig.messageId !== "string") {
          return;
        }
        const messageId = sig.messageId;
        // Already have it (our own POST reconciled first, or a duplicate
        // tick) — no fetch, and nothing to mark read.
        if (messagesRef.current.some((x) => x.id === messageId)) return;

        void (async () => {
          try {
            const res = await fetch(
              `/api/conversations/${conversationId}/messages?limit=20`,
              { credentials: "same-origin" }
            );
            if (!res.ok) return;
            const data = (await res.json()) as { messages?: Message[] };
            const fetched = data.messages?.find((x) => x.id === messageId);
            if (!fetched) return;

            // Read-cursor semantics are unchanged from when the body rode the
            // channel: only somebody ELSE's message, only while the tab is
            // visible. GET /api/conversations/[id] is what advances the cursor
            // and clears the MESSAGE bells; the messages route above does not,
            // which is why the fetch happens first and this check second.
            if (
              fetched.sender.id !== currentUserId &&
              document.visibilityState === "visible"
            ) {
              fetch(`/api/conversations/${conversationId}`).catch(() => {
                // Best-effort read receipt: opening the thread again advances
                // the cursor.
              });
            }

            setMessages((prev) => {
              if (prev.some((x) => x.id === fetched.id)) return prev;
              // The sender gets a tick for its OWN message and it can beat the
              // awaited POST response. Swallow the matching optimistic temp row
              // so the message never renders twice, even transiently.
              const rest =
                fetched.sender.id === currentUserId
                  ? prev.filter((x) => !(x.pending && x.body === fetched.body))
                  : prev;
              return [...rest, fetched];
            });
          } catch {
            // A dropped tick costs a message until the next one or a reload;
            // it must never surface as an error in the thread.
          }
        })();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, supabase, currentUserId, isDemoThread]);

  // Auto-scroll on new message — skipped when the change was a
  // prepend of older history (loadOlder re-anchors the viewport itself).
  useEffect(() => {
    if (prependingRef.current) {
      prependingRef.current = false;
      return;
    }
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    const attachment = pendingCard;
    if ((!body && !attachment) || inFlightRef.current) return;
    inFlightRef.current = true;
    setSendError(null);

    // Optimistic: show the message instantly (dimmed) and reconcile with the
    // server's row when it lands; roll back + restore the draft on failure.
    const tempId = `temp-${++tempSeq.current}-${Date.now()}`;
    const reply = replyTarget;
    const optimistic: Message = {
      id: tempId,
      body,
      attachment: attachment ?? null,
      createdAt: new Date().toISOString(),
      sender: {
        id: currentUserId,
        username: "",
        displayName: null,
        avatarUrl: null,
      },
      pending: true,
      replyToId: reply?.id ?? null,
      replyTo: reply
        ? {
            id: reply.id,
            senderId: reply.sender.id,
            displayName: reply.sender.displayName ?? reply.sender.username,
            text: reply.body || (reply.attachment ? "📈 Shared card" : ""),
            unavailable: false,
          }
        : null,
      reactions: [],
    };
    setMessages((m) => [...m, optimistic]);
    setSending(true);
    setDraft("");
    setPendingCard(null);
    setReplyTarget(null);

    // DEMO_MODE-ONLY: a fixture thread has no server row to POST to, so the
    // message is confirmed locally (it would otherwise 404 and roll straight
    // back out of the thread). Unreachable in production.
    if (isDemoThread) {
      setMessages((m) =>
        m.map((x) => (x.id === tempId ? { ...x, pending: false } : x))
      );
      inFlightRef.current = false;
      setSending(false);
      return;
    }

    const rollback = (reason: string, restoreReply = true) => {
      setMessages((m) => m.filter((x) => x.id !== tempId));
      setDraft((d) => d || body);
      if (attachment) setPendingCard((c) => c ?? attachment);
      if (reply && restoreReply) setReplyTarget((r) => r ?? reply);
      setSendError(reason);
    };

    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body,
          ...(attachment ? { attachment } : {}),
          ...(reply ? { replyToId: reply.id } : {}),
        }),
      });
      if (!res.ok) {
        // The route's own refusals, told apart so the retry advice is right:
        // 429 from the dm limiter, 403 BLOCKED / FORBIDDEN, 401 on an
        // expired session, 400 INVALID_BODY, 500 on fault.
        const code = (
          (await res.json().catch(() => null)) as { error?: string } | null
        )?.error;
        if (res.status === 404 && code === "REPLY_TARGET_NOT_FOUND") {
          // The message being replied to was deleted mid-compose: the chip
          // is dropped, not restored — a retry with it would fail forever.
          setReplyTarget(null);
          rollback("The message you were replying to was deleted. Send yours as a new message.", false);
          return;
        }
        rollback(sendFailureMessage(res.status, code));
        return;
      }
      const data = await res.json();
      if (data.message) {
        // Swap the temp row for the confirmed one (dedupe if realtime beat us).
        setMessages((m) => {
          const rest = m.filter((x) => x.id !== tempId);
          return rest.some((x) => x.id === data.message.id)
            ? rest
            : [...rest, data.message];
        });
      } else {
        rollback("Couldn't send that message. Try again.");
      }
    } catch {
      rollback("Couldn't reach Sigma. Check your connection and try again.");
    } finally {
      inFlightRef.current = false;
      setSending(false);
    }
  }

  const threadItems = useMemo(() => buildThreadItems(messages), [messages]);

  /** Pinned messages, newest pin first — derived from the loaded pages. */
  const pins = useMemo(
    () =>
      messages
        .filter((m) => m.pinnedAt && !m.deleted && !m.pending)
        .sort((a, b) => (b.pinnedAt ?? "").localeCompare(a.pinnedAt ?? "")),
    [messages]
  );
  const currentPin = pins.length > 0 ? pins[Math.min(pinIdx, pins.length - 1)] : null;

  function jumpTo(messageId: string) {
    const el = document.getElementById(`dm-${messageId}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.add("ring-1", "ring-green-400/60");
    setTimeout(() => el.classList.remove("ring-1", "ring-green-400/60"), 1200);
  }

  function jumpToPinned() {
    if (!currentPin) return;
    jumpTo(currentPin.id);
    if (pins.length > 1) setPinIdx((i) => (i + 1) % pins.length);
  }

  async function patchMessage(m: Message, action: "pin" | "unpin" | "delete") {
    setOpenMenu(null);
    setDeleteArmed(null);
    if (isDemoThread || m.pending) return;
    setActionError(null);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, messageId: m.id }),
      });
      const data = (await res.json().catch(() => null)) as { message?: Message; error?: string } | null;
      if (!res.ok || !data?.message) {
        setActionError(actionFailureMessage(res.status, data?.error));
        return;
      }
      const next = data.message;
      setMessages((prev) => prev.map((x) => (x.id === next.id ? next : x)));
      if (replyTarget?.id === next.id && next.deleted) setReplyTarget(null);
    } catch {
      setActionError("Couldn't reach Sigma. Check your connection and try again.");
    }
  }

  async function toggleReaction(m: Message, emoji: string) {
    setOpenMenu(null);
    if (isDemoThread || m.pending || m.deleted) return;
    setActionError(null);
    // Optimistic flip of the viewer's own chip; the route's summary replaces it.
    const before = m.reactions ?? [];
    const mine = before.find((r) => r.emoji === emoji)?.mine ?? false;
    const optimistic = mine
      ? before.map((r) => (r.emoji === emoji ? { ...r, count: r.count - 1, mine: false } : r)).filter((r) => r.count > 0)
      : before.some((r) => r.emoji === emoji)
        ? before.map((r) => (r.emoji === emoji ? { ...r, count: r.count + 1, mine: true } : r))
        : [...before, { emoji, count: 1, mine: true }];
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, reactions: optimistic } : x)));
    try {
      const res = await fetch(`/api/conversations/${conversationId}/messages/${m.id}/reactions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ emoji }),
      });
      const data = (await res.json().catch(() => null)) as { reactions?: DmReactionSummary[]; error?: string } | null;
      if (!res.ok || !data?.reactions) {
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, reactions: before } : x)));
        setActionError(actionFailureMessage(res.status, data?.error));
        return;
      }
      const confirmed = data.reactions;
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, reactions: confirmed } : x)));
    } catch {
      setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, reactions: before } : x)));
      setActionError("Couldn't reach Sigma. Check your connection and try again.");
    }
  }

  function startReply(m: Message) {
    setOpenMenu(null);
    if (m.deleted || m.pending) return;
    setReplyTarget(m);
  }

  // Leave a group (DELETE …/participants/me). Self-only; the thread then
  // disappears from the inbox and its bells are cleared server-side.
  const [leaving, setLeaving] = useState(false);
  async function leaveGroup() {
    if (leaving) return;
    if (!confirm("Leave this group? You'll stop getting its messages, and only a member can add you back.")) {
      return;
    }
    setLeaving(true);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/participants/me`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(String(res.status));
      window.location.assign(phoneLayoutNow() ? "/notifications?tab=messages" : "/messages");
    } catch {
      setLeaving(false);
      alert("Couldn't leave the group. Try again.");
    }
  }

  // Identity block of a 1:1 thread header. Normally a link to the other
  // person's profile — but a DEMO_MODE fixture persona has no User row (the
  // database is frozen), so /profile/<handle> notFound()s. A header that
  // doesn't navigate beats a 404 opened in front of an audience, so the
  // fixture threads render the same block unlinked. Production is unchanged:
  // isDemoThread is false for every real conversation.
  const otherIdentity = initialOther && (
    <>
      <Avatar
        src={initialOther.avatarUrl}
        alt={initialOther.username}
        size={36}
        className="!rounded-xl"
      />
      <div className="min-w-0">
        <div className="flex items-center gap-1 truncate text-[14px] font-bold text-white">
          <span className="truncate group-hover:underline">
            {initialOther.displayName ?? initialOther.username}
          </span>
          {initialOther.badges && initialOther.badges.length > 0 && (
            <BadgeRow badges={initialOther.badges} size={13} />
          )}
        </div>
        <div className="truncate text-[12px] text-ink-500">
          @{initialOther.username}
        </div>
      </div>
    </>
  );

  return (
    <div className="flex flex-col h-full">
      {/* Thread header */}
      <header className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-ink-800 bg-ink-900/85 px-3 backdrop-blur-md">
        {/* Under lg only: the phone's list stands in its alerts (alerts/phone/Messages). */}
        <Link
          href="/notifications?tab=messages"
          className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white"
          aria-label="Back"
        >
          <ArrowLeft size={18} />
        </Link>
        {isGroup ? (
          <>
            {/* The identity block opens the roster; the + is the direct
                "add people" entry (beta item 1). Fixture threads have no
                server conversation to add to, so they stay static. */}
            <button
              type="button"
              onClick={() => !isDemoThread && setMembersOpen(true)}
              disabled={isDemoThread}
              data-testid="dm-group-header"
              className="group -mx-1 flex min-w-0 items-center gap-2.5 rounded-xl px-1 py-1 text-left transition-colors hover:bg-white/[0.04] disabled:hover:bg-transparent"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-green-500/10 text-green-300 ring-1 ring-inset ring-green-400/25">
                <Users size={20} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[14px] font-bold text-white group-hover:underline">
                  {title?.trim() ||
                    members.map((o) => o.displayName ?? o.username).join(", ") ||
                    "Group"}
                </div>
                <div className="truncate text-[12px] text-ink-500" data-testid="dm-group-member-count">
                  {members.length + 1} members
                </div>
              </div>
            </button>
            {!isDemoThread && (
              <button
                type="button"
                onClick={() => setMembersOpen(true)}
                aria-label="Add people"
                title="Add people"
                data-testid="dm-group-add-people"
                className="ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-green-400/50 bg-green-400/10 text-green-400 transition hover:bg-green-400/20"
              >
                <UserPlus size={18} />
              </button>
            )}
            {!isDemoThread && (
              <button
                type="button"
                onClick={leaveGroup}
                disabled={leaving}
                aria-label="Leave group"
                title="Leave group"
                data-testid="dm-group-leave"
                className="ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-ink-700 text-ink-300 transition hover:border-red-400/50 hover:bg-red-500/10 hover:text-red-400 disabled:opacity-60"
              >
                {leaving ? <Loader2 size={16} className="animate-spin" /> : <LogOut size={16} />}
              </button>
            )}
            {membersOpen && (
              <GroupMembersModal
                conversationId={conversationId}
                members={members}
                currentUserId={currentUserId}
                onAdded={(next) => setMembers(next)}
                onClose={() => setMembersOpen(false)}
              />
            )}
          </>
        ) : (
          initialOther &&
          (isDemoThread ? (
            <div className="-mx-1 flex min-w-0 items-center gap-2.5 rounded-xl px-1 py-1">
              {otherIdentity}
            </div>
          ) : (
            <Link
              href={`/profile/${initialOther.username}`}
              className="group -mx-1 flex min-w-0 items-center gap-2.5 rounded-xl px-1 py-1 transition-colors hover:bg-white/[0.04]"
            >
              {otherIdentity}
            </Link>
          ))
        )}
      </header>

      {/* Pinned bar — the room chat's grammar: the latest pin, a tap jumps
          to it (and cycles when there are several), unpin from the bar. */}
      {currentPin && (
        <div
          className="flex shrink-0 items-center border-b border-ink-800 bg-ink-900/70 px-3 py-1.5"
          data-testid="dm-pinned-bar"
        >
          <button
            type="button"
            onClick={jumpToPinned}
            aria-label={`Pinned message ${Math.min(pinIdx, pins.length - 1) + 1} of ${pins.length} — jump to it`}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-white/[0.03]"
          >
            <span className="flex shrink-0 flex-col gap-[2px]" aria-hidden>
              {(pins.length > 3 ? [0, 1, 2] : pins.map((_, i) => i)).map((i) => (
                <span
                  key={i}
                  className={cn(
                    "w-[3px] rounded-full",
                    pins.length > 3 ? "h-2" : "h-3",
                    i === Math.min(pinIdx, pins.length - 1) % 3 ? "bg-green-400" : "bg-green-400/30"
                  )}
                />
              ))}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[10.5px] font-bold uppercase tracking-[0.12em] text-green-300/90">
                Pinned{pins.length > 1 ? ` ${Math.min(pinIdx, pins.length - 1) + 1}/${pins.length}` : ""}
                <span className="ml-1.5 normal-case tracking-normal text-ink-500">
                  {currentPin.sender.id === currentUserId ? "You" : currentPin.sender.displayName ?? currentPin.sender.username}
                </span>
              </span>
              <span className="block truncate text-[12.5px] text-ink-200">
                {currentPin.body || (currentPin.attachment ? "📈 Shared card" : "")}
              </span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => void patchMessage(currentPin, "unpin")}
            aria-label="Unpin"
            title="Unpin"
            className="ml-1 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-500 transition hover:bg-white/10 hover:text-white"
          >
            <PinOff size={13} />
          </button>
        </div>
      )}

      {/* Messages */}
      <div
        ref={scrollRef}
        data-chat-scroll
        onScroll={(e) => {
          // Near the top with more history above → pull the next page.
          if (e.currentTarget.scrollTop <= 60) void loadOlder();
        }}
        className="flex-1 overflow-y-auto px-4 py-4"
      >
        {loading ? (
          <ThreadSkeleton />
        ) : loadError ? (
          <div className="pt-10 text-center">
            <p className="text-sm font-semibold text-ink-200">
              Couldn&apos;t load this conversation
            </p>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="mt-3 rounded-full border border-ink-600 px-4 py-1.5 text-xs font-bold text-white transition hover:bg-white/[0.06]"
            >
              Try again
            </button>
          </div>
        ) : messages.length === 0 ? (
          <div className="pt-10 text-center text-sm text-ink-500">
            No messages yet. Say hi 👋
          </div>
        ) : (
          <div className="flex flex-col">
            {/* Older-page spinner — the NewMessageModal loading-row recipe. */}
            {loadingOlder && (
              <div className="flex justify-center py-2">
                <Loader2 size={18} className="animate-spin text-ink-400" />
              </div>
            )}
            {threadItems.map((it, i) =>
              it.kind === "divider" ? (
                <DayDivider key={it.key} label={it.label} />
              ) : (
                <MessageBubbleRow
                  key={it.m.id}
                  m={it.m}
                  fromMe={it.m.sender.id === currentUserId}
                  newGroup={it.newGroup}
                  // Suppress the group top-margin right after a divider — the
                  // divider's own my-3 already provides the gap. (Only the
                  // margin: the sender label still shows on the first message
                  // of a day, which it used to lose along with the margin.)
                  afterDivider={threadItems[i - 1]?.kind === "divider"}
                  groupEnd={it.groupEnd}
                  isGroup={isGroup}
                  interactive={!isDemoThread}
                  menuOpen={openMenu?.id === it.m.id ? openMenu.kind : null}
                  onMenu={(kind) => {
                    setOpenMenu(kind ? { id: it.m.id, kind } : null);
                    if (kind !== "actions") setDeleteArmed(null);
                  }}
                  deleteArmed={deleteArmed === it.m.id}
                  onArmDelete={() => setDeleteArmed(it.m.id)}
                  onReply={startReply}
                  onTogglePin={(m) => void patchMessage(m, m.pinnedAt ? "unpin" : "pin")}
                  onDelete={(m) => void patchMessage(m, "delete")}
                  onReact={(m, emoji) => void toggleReaction(m, emoji)}
                  onJumpTo={jumpTo}
                />
              )
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={send}
        className="flex flex-col gap-2 border-t border-ink-800 bg-ink-900 p-3"
      >
        {/* Staged PnL card (shared from the terminal) — ready to send. */}
        {pendingCard && (
          <ComposerCardChip
            card={pendingCard}
            onRemove={() => setPendingCard(null)}
          />
        )}
        {/* Reply chip — the room composer's recipe. */}
        {replyTarget && (
          <div
            className="flex items-center gap-2 rounded-lg border-l-2 border-green-400/70 bg-white/[0.04] px-2.5 py-1.5"
            data-testid="dm-reply-chip"
          >
            <Reply size={12} className="shrink-0 text-green-300" />
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink-300">
              Replying to{" "}
              <span className="font-bold text-green-300">
                {replyTarget.sender.id === currentUserId ? "yourself" : replyTarget.sender.displayName ?? replyTarget.sender.username}
              </span>{" "}
              — {replyTarget.body || (replyTarget.attachment ? "📈 Shared card" : "")}
            </span>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              aria-label="Cancel reply"
              className="grid h-5 w-5 shrink-0 place-items-center rounded-md text-ink-500 transition hover:bg-white/10 hover:text-white"
            >
              <X size={11} />
            </button>
          </div>
        )}
        {/* Refused send — the reason, where the rolled-back draft reappears.
            Cleared the moment the next send is attempted. */}
        {sendError && (
          <p role="alert" className="text-[12.5px] text-red-400">
            {sendError}
          </p>
        )}
        {actionError && !sendError && (
          <p role="alert" className="text-[12.5px] text-red-400">
            {actionError}
          </p>
        )}
        <div className="flex items-center gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={pendingCard ? "Add a message (optional)" : "Start a new message"}
            maxLength={2000}
            className="h-11 flex-1 rounded-full border border-ink-700 bg-ink-800 px-4 text-[14px] text-white placeholder:text-ink-500 transition-colors focus:border-green-400/55 focus:outline-none"
          />
          <button
            type="submit"
            disabled={(!draft.trim() && !pendingCard) || sending}
            className="flex h-11 w-11 items-center justify-center rounded-full bg-green-500 text-black transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-500"
            aria-label="Send"
          >
            {sending ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ── Thread grouping: day dividers + consecutive-message grouping ─────── */

const GROUP_GAP_MS = 5 * 60_000;

interface DividerItem {
  kind: "divider";
  key: string;
  label: string;
}
interface MsgItem {
  kind: "msg";
  m: Message;
  newGroup: boolean;
  groupEnd: boolean;
}
type ThreadItem = DividerItem | MsgItem;

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
function dayLabel(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  if (same(d, now)) return "Today";
  if (same(d, yest)) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}
function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Fold a flat message list into render items: a day-divider before the first
 *  message of each calendar day, and per-message grouping flags so consecutive
 *  same-sender messages (within GROUP_GAP_MS) render tight, with the timestamp
 *  only on the last of a run. */
function buildThreadItems(messages: Message[]): ThreadItem[] {
  const items: ThreadItem[] = [];
  let lastDay = "";
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const prev = messages[i - 1];
    const next = messages[i + 1];
    const day = dayKey(m.createdAt);
    if (day !== lastDay) {
      items.push({
        kind: "divider",
        key: `d-${day}-${i}`,
        label: dayLabel(m.createdAt),
      });
      lastDay = day;
    }
    const t = new Date(m.createdAt).getTime();
    const groupedWithPrev =
      !!prev &&
      prev.sender.id === m.sender.id &&
      dayKey(prev.createdAt) === day &&
      t - new Date(prev.createdAt).getTime() < GROUP_GAP_MS;
    const groupedWithNext =
      !!next &&
      next.sender.id === m.sender.id &&
      dayKey(next.createdAt) === day &&
      new Date(next.createdAt).getTime() - t < GROUP_GAP_MS;
    items.push({
      kind: "msg",
      m,
      newGroup: !groupedWithPrev,
      groupEnd: !groupedWithNext,
    });
  }
  return items;
}

function DayDivider({ label }: { label: string }) {
  return (
    <div className="my-3 flex items-center justify-center">
      <span className="rounded-full bg-ink-800 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.12em] text-ink-500 ring-1 ring-inset ring-white/[0.04]">
        {label}
      </span>
    </div>
  );
}

function TextBubble({ body, fromMe }: { body: string; fromMe: boolean }) {
  return (
    <div
      className={cn(
        "max-w-full rounded-2xl px-3.5 py-2 text-[14.5px] leading-snug shadow-sm",
        fromMe
          ? "rounded-br-md bg-green-500 text-black"
          : "rounded-bl-md bg-ink-800 text-white ring-1 ring-inset ring-white/[0.06]"
      )}
    >
      <p className="whitespace-pre-wrap break-words">{body}</p>
    </div>
  );
}

function MessageBubbleRow({
  m,
  fromMe,
  newGroup,
  afterDivider = false,
  groupEnd,
  isGroup = false,
  interactive = true,
  menuOpen,
  onMenu,
  deleteArmed,
  onArmDelete,
  onReply,
  onTogglePin,
  onDelete,
  onReact,
  onJumpTo,
}: {
  m: Message;
  fromMe: boolean;
  newGroup: boolean;
  /** The row right after a day divider: no top margin (the divider's own). */
  afterDivider?: boolean;
  groupEnd: boolean;
  /** Group threads label who sent each message — a 1:1 thread doesn't need
   *  it (there is only one other person). */
  isGroup?: boolean;
  /** False on a fixture thread: no server row to pin, delete or react to. */
  interactive?: boolean;
  menuOpen: "actions" | "emoji" | null;
  onMenu: (kind: "actions" | "emoji" | null) => void;
  deleteArmed: boolean;
  onArmDelete: () => void;
  onReply: (m: Message) => void;
  onTogglePin: (m: Message) => void;
  onDelete: (m: Message) => void;
  onReact: (m: Message, emoji: string) => void;
  onJumpTo: (messageId: string) => void;
}) {
  const card =
    m.attachment && m.attachment.type === "pnl_card" ? m.attachment : null;
  const hasText = Boolean(m.body?.trim());
  const { pos, measure } = useDropPosition();
  // Both popups anchor on the ⋯ trigger: measuring the React menu ITEM (which
  // sits inside the already-open menu, well left of the trigger on a
  // right-aligned row) read "room to the right" and let the emoji grid run
  // past the viewport edge.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const reactions = m.reactions ?? [];
  const canAct = interactive && !m.pending && !m.deleted;

  // Legacy attachment-only DM whose attachment no longer passes the tightened
  // http(s)-only schema arrives as attachment:null + empty body — show a muted
  // placeholder rather than an empty bubble. A deleted message takes the
  // same muted shape with its own words (the row stays so replies to it and
  // the thread's grouping keep their place).
  if (m.deleted || (!hasText && !card)) {
    return (
      <div
        id={`dm-${m.id}`}
        className={cn(
          "flex rounded-2xl",
          fromMe ? "justify-end" : "justify-start",
          newGroup && !afterDivider ? "mt-3" : "mt-0.5"
        )}
        data-testid={m.deleted ? "dm-deleted" : undefined}
      >
        <div className="max-w-[75%] rounded-2xl bg-ink-800/60 px-3.5 py-2 text-[13px] italic leading-snug text-ink-500 ring-1 ring-inset ring-white/[0.04]">
          {m.deleted ? "Message deleted" : "Unsupported attachment"}
        </div>
      </div>
    );
  }

  // The ⋯ trigger and its popups: the room chat's row, with DM permissions
  // (pin and unpin for everyone, delete for the sender, react for everyone).
  const actions = canAct && (
    <span className="relative mb-1 shrink-0 self-end">
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          measure(e.currentTarget, 190);
          onMenu(menuOpen === "actions" ? null : "actions");
        }}
        aria-label="Message actions"
        aria-expanded={menuOpen === "actions"}
        data-testid="dm-message-actions"
        className={cn(
          "grid h-6 w-6 place-items-center rounded-[5px] text-ink-500 opacity-0 transition hover:bg-white/10 hover:text-white focus-visible:opacity-100 group-hover/msg:opacity-100 [@media(hover:none)]:opacity-60",
          (m.pinnedAt || menuOpen) && "text-green-300 opacity-100"
        )}
      >
        <MoreHorizontal size={13} />
      </button>
      {menuOpen === "actions" && (
        <>
          <PopupBackdrop label="Close menu" onClose={() => onMenu(null)} />
          <div
            role="menu"
            className={cn("absolute", pos.down ? "top-8" : "bottom-8", pos.right ? "right-0" : "left-0", MENU_PANEL_CLASS)}
          >
            <button type="button" role="menuitem" onClick={() => onReply(m)} className={MENU_ITEM_CLASS}>
              <Reply size={14} className="text-green-300" /> Reply
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                measure(triggerRef.current, 130);
                onMenu("emoji");
              }}
              className={MENU_ITEM_CLASS}
            >
              <SmilePlus size={14} className="text-green-300" /> React
            </button>
            <button type="button" role="menuitem" onClick={() => onTogglePin(m)} className={MENU_ITEM_CLASS}>
              {m.pinnedAt ? <PinOff size={14} className="text-green-300" /> : <Pin size={14} className="text-green-300" />}
              {m.pinnedAt ? "Unpin" : "Pin"}
            </button>
            {fromMe && (
              <button
                type="button"
                role="menuitem"
                onClick={() => (deleteArmed ? onDelete(m) : onArmDelete())}
                aria-label={deleteArmed ? "Confirm delete" : "Delete"}
                className={cn(MENU_ITEM_CLASS, "text-rose-300", deleteArmed && "bg-rose-500/15")}
              >
                <Trash2 size={14} /> {deleteArmed ? "Confirm delete" : "Delete"}
              </button>
            )}
          </div>
        </>
      )}
      {menuOpen === "emoji" && (
        <ReactionPicker pos={pos} onPick={(emoji) => onReact(m, emoji)} onClose={() => onMenu(null)} />
      )}
    </span>
  );

  return (
    <div
      id={`dm-${m.id}`}
      className={cn(
        "group/msg flex flex-col rounded-2xl transition-shadow",
        fromMe ? "items-end" : "items-start",
        newGroup && !afterDivider ? "mt-3" : "mt-0.5",
        m.pending && "opacity-60"
      )}
      data-testid="dm-row"
    >
      <div className={cn("flex max-w-[86%] items-end gap-1", fromMe ? "flex-row-reverse" : "flex-row")}>
        <div
          className={cn(
            "flex min-w-0 max-w-full flex-col gap-1",
            fromMe ? "items-end" : "items-start"
          )}
        >
          {/* Group threads carry no sender identity otherwise — every
              participant's messages rendered identically, so a group chat was
              unreadable. Shown once per run of consecutive messages, and never
              for your own (they're already right-aligned). */}
          {isGroup && !fromMe && newGroup && (
            <span className="px-1 text-[11px] font-bold text-ink-300">
              {m.sender.displayName ?? m.sender.username}
            </span>
          )}
          {m.replyTo && (
            <ReplyQuote
              displayName={m.replyTo.displayName}
              text={m.replyTo.text}
              mine={fromMe}
              unavailable={m.replyTo.unavailable}
              onClick={m.replyTo.unavailable ? undefined : () => onJumpTo(m.replyTo!.id)}
            />
          )}
          {hasText && <TextBubble body={m.body} fromMe={fromMe} />}
          {card && <PnlCardBubble card={card} fromMe={fromMe} />}
          {reactions.length > 0 && (
            <ReactionChips
              reactions={reactions}
              onToggle={canAct ? (emoji) => onReact(m, emoji) : undefined}
              alignEnd={fromMe}
            />
          )}
        </div>
        {actions}
      </div>
      {groupEnd && (
        <span className="mt-1 flex items-center gap-1 px-1 text-[10.5px] font-medium text-ink-400">
          {m.pinnedAt && !m.pending && <Pin size={9} className="text-green-300" aria-label="Pinned" />}
          {m.pending ? "Sending…" : formatTime(m.createdAt)}
        </span>
      )}
    </div>
  );
}

/** Bubble-shaped skeleton while the thread loads (replaces the old spinner). */
function ThreadSkeleton() {
  const rows = [
    { me: false, w: "56%" },
    { me: false, w: "40%" },
    { me: true, w: "48%" },
    { me: false, w: "64%" },
    { me: true, w: "34%" },
    { me: true, w: "52%" },
    { me: false, w: "44%" },
  ];
  return (
    <div className="flex animate-pulse flex-col gap-2 pt-2">
      {rows.map((r, i) => (
        <div key={i} className={cn("flex", r.me ? "justify-end" : "justify-start")}>
          <div
            className={cn(
              "h-9 rounded-2xl bg-ink-800",
              r.me ? "rounded-br-md" : "rounded-bl-md"
            )}
            style={{ width: r.w }}
          />
        </div>
      ))}
    </div>
  );
}

/** Compact preview of the staged PnL card sitting in the composer, with a
 *  remove button. */
function ComposerCardChip({
  card,
  onRemove,
}: {
  card: DMAttachment;
  onRemove: () => void;
}) {
  const isLiq = card.variant === "liquidity";
  const valueColor = card.up
    ? isLiq
      ? "text-sky-300"
      : "text-green-400"
    : "text-rose-400";
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-xl border bg-ink-800 px-2.5 py-2",
        isLiq ? "border-sky-400/30" : "border-green-400/30"
      )}
    >
      <Avatar
        src={card.avatarUrl ?? null}
        alt={card.username}
        size={36}
        className="!rounded-lg shrink-0"
      />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="truncate text-[11px] font-bold uppercase tracking-wide text-ink-400">
          {card.title}
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className={cn("text-[14px] font-black tabular-nums", valueColor)}>
            {card.primary}
          </span>
          {card.secondary && (
            <span className={cn("text-[12px] font-bold", valueColor)}>
              {card.secondary}
            </span>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label="Remove card"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-400 transition hover:bg-white/10 hover:text-white"
      >
        <X size={15} />
      </button>
    </div>
  );
}

/** Rich PnL card bubble — a shared Token/Liquidity PnL rendered in-thread.
 *  Tapping it opens the linked Sigma page. */
function PnlCardBubble({
  card,
  fromMe,
}: {
  card: DMAttachment;
  fromMe: boolean;
}) {
  const isLiq = card.variant === "liquidity";
  const accent = isLiq ? "#38bdf8" : "#4ade80";
  const glow = isLiq ? "rgba(56,189,248,0.18)" : "rgba(74,222,128,0.18)";
  const valueColor = card.up
    ? isLiq
      ? "text-sky-300"
      : "text-green-400"
    : "text-rose-400";
  // Defense-in-depth: never hand a non-http(s) URL (javascript:, data:, …) to
  // the <a href>. The schema rejects these at write time now, but attachments
  // stored before the tightening still flow through here — degrade to a
  // non-clickable card instead of a live link (and never crash the thread).
  const safeUrl = /^https?:\/\//i.test(card.url) ? card.url : null;
  const frameClass = cn(
    // Fixed comfortable width (not a % of the already-capped message wrapper —
    // that double-constraint squeezed the card and clipped the headline
    // figure); max-w-full lets it shrink to fit a very narrow column.
    "group block w-[280px] max-w-full overflow-hidden rounded-2xl border bg-ink-950 transition",
    fromMe ? "rounded-br-sm" : "rounded-bl-sm",
    isLiq ? "border-sky-400/25" : "border-green-400/25",
    safeUrl && "hover:-translate-y-px",
    safeUrl && (isLiq ? "hover:border-sky-400/50" : "hover:border-green-400/50")
  );
  const body = (
    <div className="relative p-3.5">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          background: `radial-gradient(120% 95% at 82% 8%, ${glow}, transparent 60%)`,
        }}
      />
      <div className="relative">
        {/* Identity */}
        <div className="flex items-center gap-2">
          <Avatar
            src={card.avatarUrl ?? null}
            alt={card.username}
            size={30}
            className="!rounded-lg shrink-0"
          />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-extrabold text-white">
              {card.name}
            </div>
            <div className="truncate text-[11px] text-ink-400">
              @{card.username}
            </div>
          </div>
        </div>

        {/* Headline figures */}
        <div className="mt-3">
          <div className="text-[9px] font-bold uppercase tracking-wide text-ink-500">
            {card.title}
          </div>
          <div
            className={cn(
              "text-[26px] font-black leading-none tabular-nums",
              valueColor
            )}
          >
            {card.primary}
          </div>
          {card.secondary && (
            <div className={cn("mt-1 text-[13px] font-extrabold", valueColor)}>
              {card.secondary}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-3 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <SigmaMark size={18} stroke={accent} glyphFill={accent} title="Sigma" />
            <span className="text-[12px] font-black" style={{ color: accent }}>
              Sigma
            </span>
          </div>
          {safeUrl && (
            <span className="text-[11px] font-bold text-ink-400 transition group-hover:text-white">
              View →
            </span>
          )}
        </div>
      </div>
    </div>
  );
  return safeUrl ? (
    <a
      href={safeUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={frameClass}
    >
      {body}
    </a>
  ) : (
    <div className={frameClass}>{body}</div>
  );
}
