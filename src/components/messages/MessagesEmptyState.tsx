"use client";

// Right column when no chat is selected — a clean centered empty state.
// Clicking it opens the New Message modal.

import { useState } from "react";
import { MessagesSquare } from "lucide-react";
import { NewMessageModal } from "./NewMessageModal";

export function MessagesEmptyState() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex h-full flex-col items-center justify-center px-8 text-center">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="group flex flex-col items-center"
      >
        <span className="mb-5 flex h-24 w-24 items-center justify-center rounded-[18px] bg-green-500/10 text-green-300 ring-1 ring-inset ring-green-400/25 transition group-hover:bg-green-500/15 group-hover:ring-green-400/40">
          <MessagesSquare size={44} />
        </span>
        <span className="text-[24px] font-black tracking-tight text-white">
          Start a conversation
        </span>
      </button>
      <p className="mt-2 max-w-sm text-[14px] text-ink-400">
        Send a direct message to anyone on Sigma. Pick up where you left off or
        reach someone new.
      </p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-5 inline-flex h-10 items-center rounded-full bg-green-500 px-5 text-[13.5px] font-extrabold text-black transition hover:bg-green-400"
      >
        New message
      </button>
      {open && <NewMessageModal onClose={() => setOpen(false)} />}
    </div>
  );
}
