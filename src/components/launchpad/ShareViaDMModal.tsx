"use client";

// ShareViaDMModal — the real "Send via DM" composer opened from the
// launchpad ⋯ menus. Shows a preview of the selected item, a recipient
// picker (the same /api/users/search the global search uses), and a
// message composer PRE-FILLED with the item. Sending creates (or reuses)
// the 1:1 conversation and posts an actual direct message via the
// existing conversations API, then offers to open the thread.

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  Loader2,
  Search as SearchIcon,
  Send,
  X,
} from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import type { ShareDMPayload } from "./useShareDM";

interface SearchUser {
  id: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
}

export function ShareViaDMModal({
  payload,
  onClose,
}: {
  payload: ShareDMPayload;
  onClose: () => void;
}) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [recipient, setRecipient] = useState<SearchUser | null>(
    payload.recipient ?? null
  );
  // A locked share is addressed to its pre-selected person alone (see
  // ShareDMPayload.lockRecipient): no Change, and send() goes to that id
  // whatever the state says.
  const recipientLocked =
    payload.lockRecipient === true && payload.recipient !== undefined;
  const [body, setBody] = useState(payload.message);
  const [sending, setSending] = useState(false);
  const [sentConvId, setSentConvId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Esc closes.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Debounced recipient search — paused once a recipient is chosen.
  useEffect(() => {
    if (recipient || !q.trim()) {
      setResults([]);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/users/search?q=${encodeURIComponent(q)}`
        );
        const data = await res.json();
        setResults(data.users ?? []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [q, recipient]);

  async function send() {
    if (!recipient || !body.trim() || sending) return;
    if (recipientLocked && recipient.id !== payload.recipient?.id) {
      // Never a silent dead button: say who this share may go to.
      setError(
        `This message can only go to @${payload.recipient?.username ?? "its author"}.`
      );
      return;
    }
    setSending(true);
    setError(null);
    let delivered: string | null = null;
    try {
      const cRes = await fetch("/api/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: recipient.id }),
      });
      const cData = await cRes.json();
      const convId: string | undefined = cData?.conversation?.id;
      if (!cRes.ok || !convId) throw new Error("conversation");

      const mRes = await fetch(`/api/conversations/${convId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          body: body.trim(),
          ...(payload.attachment ? { attachment: payload.attachment } : {}),
        }),
      });
      if (!mRes.ok) throw new Error("message");
      setSentConvId(convId);
      delivered = convId;
    } catch {
      setError("Couldn't send that message. Please try again.");
    } finally {
      setSending(false);
    }
    // Outside the try: a throwing caller callback must never turn a
    // delivered message into the "Couldn't send" state.
    if (delivered) payload.onSent?.(delivered);
  }

  return (
    <div
      className="fixed inset-0 z-[230] flex items-center justify-center px-4 py-10 bg-black/70 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-md rounded-2xl border border-ink-700 bg-ink-950 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Share via direct message"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 h-12 border-b border-ink-800">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-white">
            Share via DM
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 grid place-items-center rounded-full text-ink-400 hover:text-white hover:bg-ink-800 transition"
          >
            <X size={16} />
          </button>
        </div>

        {sentConvId ? (
          // Success state.
          <div className="p-6 flex flex-col items-center text-center gap-3">
            <div className="h-12 w-12 rounded-full bg-green-500/15 border border-green-400/40 grid place-items-center">
              <Check size={22} className="text-green-300" />
            </div>
            <div className="text-white font-bold">
              Sent to @{recipient?.username}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <button
                type="button"
                onClick={() => router.push(`/messages/${sentConvId}`)}
                className="h-9 px-4 rounded-full bg-green-500 text-black text-[13px] font-extrabold hover:bg-green-400 transition"
              >
                View conversation
              </button>
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-full border border-ink-700 text-white text-[13px] font-bold hover:bg-ink-800 transition"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 space-y-3">
            {/* Item preview */}
            <div className="flex items-center gap-3 rounded-xl border border-ink-800 bg-white/[0.02] px-3 py-2.5">
              {payload.avatarUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={payload.avatarUrl}
                  alt=""
                  aria-hidden
                  className="shrink-0 rounded-lg object-cover bg-ink-900"
                  style={{ width: 38, height: 38 }}
                />
              ) : (
                <div
                  className="shrink-0 grid place-items-center rounded-lg bg-ink-900 text-[20px]"
                  style={{ width: 38, height: 38 }}
                  aria-hidden
                >
                  {payload.emoji ?? "📌"}
                </div>
              )}
              <div className="min-w-0 flex flex-col leading-tight">
                <span className="truncate text-[14px] font-extrabold text-white">
                  {payload.title}
                </span>
                {payload.subtitle && (
                  <span className="truncate text-[12px] text-ink-400 mt-0.5">
                    {payload.subtitle}
                  </span>
                )}
              </div>
            </div>

            {/* Recipient */}
            {recipient ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-green-500/40 bg-green-500/10 px-3 py-2">
                <Avatar
                  src={recipient.avatarUrl}
                  alt={recipient.username}
                  size={32}
                  className="!rounded-lg shrink-0"
                />
                <div className="min-w-0 flex flex-col leading-tight flex-1">
                  <span className="truncate text-[13px] font-bold text-white">
                    {recipient.displayName ?? recipient.username}
                  </span>
                  <span className="truncate text-[11px] text-ink-400">
                    @{recipient.username}
                  </span>
                </div>
                {!recipientLocked && (
                  <button
                    type="button"
                    onClick={() => {
                      setRecipient(null);
                      setQ("");
                    }}
                    className="shrink-0 h-7 px-3 rounded-full border border-ink-700 text-[11px] font-bold text-white hover:bg-ink-800 transition"
                  >
                    Change
                  </button>
                )}
              </div>
            ) : (
              <div>
                <div className="relative">
                  <SearchIcon
                    size={16}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400 pointer-events-none"
                  />
                  <input
                    autoFocus
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search people to send to"
                    className="h-10 w-full rounded-full bg-ink-900 border border-ink-700 pl-9 pr-4 text-[13px] text-white placeholder:text-ink-500 focus:outline-none focus:border-ink-500 transition"
                  />
                </div>
                {(searching || results.length > 0) && (
                  <div className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-ink-800 divide-y divide-ink-800">
                    {searching && results.length === 0 ? (
                      <div className="flex justify-center py-4">
                        <Loader2
                          size={16}
                          className="animate-spin text-ink-400"
                        />
                      </div>
                    ) : (
                      results.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            setRecipient(u);
                            setResults([]);
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-ink-800/60 transition text-left"
                        >
                          <Avatar
                            src={u.avatarUrl}
                            alt={u.username}
                            size={32}
                            className="!rounded-lg shrink-0"
                          />
                          <div className="min-w-0 flex flex-col leading-tight">
                            <span className="truncate text-[13px] font-bold text-white">
                              {u.displayName ?? u.username}
                            </span>
                            <span className="truncate text-[11px] text-ink-400">
                              @{u.username}
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
                {!searching && q.trim() && results.length === 0 && (
                  <p className="mt-2 text-center text-[12px] text-ink-500 py-2">
                    No people match “{q}”.
                  </p>
                )}
              </div>
            )}

            {/* Composer — pre-filled with the item. */}
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="Add a message"
              className="w-full rounded-xl bg-ink-900 border border-ink-700 px-3 py-2.5 text-[13px] text-white placeholder:text-ink-500 focus:outline-none focus:border-ink-500 transition resize-none leading-snug"
            />

            {error && <p className="text-rose-400 text-[12px]">{error}</p>}

            {/* Send */}
            <button
              type="button"
              onClick={send}
              disabled={!recipient || !body.trim() || sending}
              className={cn(
                "w-full h-11 rounded-full inline-flex items-center justify-center gap-2 text-[13px] font-extrabold transition",
                !recipient || !body.trim() || sending
                  ? "bg-ink-800 text-ink-500 cursor-not-allowed"
                  : "bg-green-500 text-black hover:bg-green-400"
              )}
            >
              {sending ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <Send size={15} />
              )}
              {recipient ? `Send to @${recipient.username}` : "Send"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
