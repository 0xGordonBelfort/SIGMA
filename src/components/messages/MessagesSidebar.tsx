"use client";

// Middle column of the X-style Messages layout: header + search + the
// conversation list. Persists across the index (empty state) and a thread.

import { useState } from "react";
import { usePathname } from "next/navigation";
import { MessagesSquare, PenSquare, Search } from "lucide-react";
import { ConversationList } from "./ConversationList";
import { NewMessageModal } from "./NewMessageModal";

export function MessagesSidebar() {
  const pathname = usePathname();
  const activeId = pathname.startsWith("/messages/")
    ? pathname.split("/")[2]
    : undefined;
  const [query, setQuery] = useState("");
  const [composeOpen, setComposeOpen] = useState(false);

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-ink-800 bg-ink-900/85 px-4 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-2xl bg-green-400/15 text-green-300">
            <MessagesSquare size={17} />
          </span>
          <h1 className="text-[19px] font-black tracking-[0.03em] text-white">
            Messages
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setComposeOpen(true)}
          aria-label="New message"
          title="New message"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-green-400/12 text-green-300 ring-1 ring-inset ring-green-400/25 transition hover:bg-green-400/20 hover:text-green-200 active:scale-95"
        >
          <PenSquare size={16} />
        </button>
      </header>

      <div className="shrink-0 px-3 pb-2 pt-3">
        <div className="flex h-10 items-center gap-2 rounded-full border border-ink-700 bg-ink-800 px-3.5 transition-colors focus-within:border-green-400/45">
          <Search size={15} className="shrink-0 text-ink-500" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Direct Messages"
            aria-label="Search Direct Messages"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder:text-ink-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <ConversationList activeId={activeId} query={query} />
      </div>

      {composeOpen && <NewMessageModal onClose={() => setComposeOpen(false)} />}
    </div>
  );
}
