"use client";

// Pinned super chats above the live chat. Renders the most recent N as
// bold-green "tip cards" with sender avatar + handle + amount badge. Also
// listens for new ones on super_chats:{streamId} and momentarily pops a
// top-of-screen banner so people not looking at the chat panel see it too.
import { useEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { Avatar } from "@/components/ui/Avatar";
import { createClient } from "@/lib/supabase/client";

interface SuperChat {
  id: string;
  amountUsd: number;
  message: string;
  paidAt: string | null;
  createdAt: string;
  sender: {
    id: string;
    username: string;
    avatarUrl: string | null;
  };
}

const MAX_PINNED = 6;
const BANNER_DURATION_MS = 6000;

export function SuperChatsPanel({ streamId }: { streamId: string }) {
  const [items, setItems] = useState<SuperChat[]>([]);
  const [banner, setBanner] = useState<SuperChat | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const supabase = createClient();

  // Initial hydration.
  useEffect(() => {
    fetch(`/api/streams/${streamId}/super-chats`)
      .then((r) => r.json())
      .then((d) => setItems((d.superChats ?? []).slice(0, MAX_PINNED)))
      .catch(() => {
        // Hydration only: the panel stays empty until a new super chat
        // arrives on the channel below.
      });
  }, [streamId]);

  // Realtime — listen for newly paid super chats. The route broadcasts on
  // both chat:{streamId} (event "super_chat") and super_chats:{streamId}
  // (event "new"); we use the dedicated channel here.
  useEffect(() => {
    const channel = supabase
      .channel(`super_chats:${streamId}`)
      .on("broadcast", { event: "new" }, (payload) => {
        const sc = payload.payload as SuperChat;
        setItems((cur) => [sc, ...cur].slice(0, MAX_PINNED));
        // Pop a banner for BANNER_DURATION_MS.
        if (bannerTimer.current) clearTimeout(bannerTimer.current);
        setBanner(sc);
        bannerTimer.current = setTimeout(
          () => setBanner(null),
          BANNER_DURATION_MS
        );
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      if (bannerTimer.current) clearTimeout(bannerTimer.current);
    };
  }, [streamId, supabase]);

  if (items.length === 0 && !banner) return null;

  return (
    <>
      {/* Pinned panel — sits inside the chat sidebar, above ChatPanel. */}
      {items.length > 0 && (
        <div className="border-b border-ink-700 px-3 py-2">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-[10px] font-bold uppercase tracking-widest text-ink-400 inline-flex items-center gap-1.5">
              <Sparkles size={10} className="text-yellow-400" /> Super Chats
            </h3>
            <span className="text-[10px] text-ink-500 tabular-nums">
              {items.length}
            </span>
          </div>
          <div className="space-y-1.5 max-h-44 overflow-y-auto">
            {items.map((sc) => (
              <SuperChatRow key={sc.id} sc={sc} />
            ))}
          </div>
        </div>
      )}

      {/* Top-of-screen banner — fixed across the viewport for a few seconds */}
      {banner && <SuperChatBanner sc={banner} onClose={() => setBanner(null)} />}
    </>
  );
}

function SuperChatRow({ sc }: { sc: SuperChat }) {
  return (
    <div className="rounded-xl bg-green-500/10 border border-green-500/40 px-2.5 py-2">
      <div className="flex items-center gap-2">
        <Avatar
          src={sc.sender.avatarUrl}
          alt={sc.sender.username}
          size={22}
          className="!rounded-lg shrink-0"
        />
        <span className="text-[11px] font-bold text-white truncate flex-1">
          @{sc.sender.username}
        </span>
        <span
          className="text-[11px] font-extrabold text-green-300 tabular-nums px-1.5 py-0.5 rounded-md bg-green-500/20"
          style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.7)" }}
        >
          ${sc.amountUsd}
        </span>
      </div>
      <div
        className="mt-1 text-[12px] font-bold text-green-300 break-words leading-snug"
        style={{ textShadow: "0 0 4px rgba(74, 222, 128, 0.45)" }}
      >
        {sc.message}
      </div>
    </div>
  );
}

function SuperChatBanner({
  sc,
  onClose,
}: {
  sc: SuperChat;
  onClose: () => void;
}) {
  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[120] w-[min(92vw,520px)]">
      <div
        className="rounded-2xl border border-green-400 bg-black/90 backdrop-blur shadow-2xl px-4 py-3 flex items-center gap-3 animate-[fadeIn_0.18s_ease-out]"
        style={{
          boxShadow:
            "0 0 16px rgba(74, 222, 128, 0.6), 0 0 32px rgba(74, 222, 128, 0.3)",
        }}
      >
        <Avatar
          src={sc.sender.avatarUrl}
          alt={sc.sender.username}
          size={36}
          className="!rounded-xl shrink-0"
        />
        <div className="flex-1 min-w-0">
          <div className="text-[11px] text-ink-400 truncate">
            <span
              className="text-green-300 font-bold"
              style={{ textShadow: "0 0 5px rgba(74, 222, 128, 0.6)" }}
            >
              @{sc.sender.username}
            </span>{" "}
            sent a Super Chat
          </div>
          <div
            className="text-sm font-extrabold text-green-300 break-words leading-snug truncate"
            style={{ textShadow: "0 0 6px rgba(74, 222, 128, 0.5)" }}
          >
            {sc.message}
          </div>
        </div>
        <span
          className="text-base font-extrabold text-green-300 tabular-nums px-2 py-1 rounded-lg bg-green-500/15"
          style={{ textShadow: "0 0 8px rgba(74, 222, 128, 0.7)" }}
        >
          ${sc.amountUsd}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss"
          className="h-7 w-7 rounded-full text-ink-400 hover:bg-ink-800 inline-flex items-center justify-center"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
