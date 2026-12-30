"use client";

// The phone's search. Its button stands over the bottom bar's plus, and it opens on that
// line (`low`). Founder, 2026-12-30: "The search bar should take place on the eyeline that the
// new search icon is positioned in". The keyboard lifts it.
//
// In a live room its icon is over the chat (liveroom/phone/ChatTools), and it opens in the
// room's top row (feed/home/HomeBalanceHeader).
//
// What it finds covers the page as soon as something is typed (SearchResults); before that the
// page under it stays as it is.

import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import { useKeyboardRoom } from "@/components/token/phone/useKeyboardRoom";
import { cn } from "@/lib/utils";
import s from "./search.module.css";

const results = warmableLazy<typeof import("./SearchResults"), { query: string; low?: boolean }>(
  () => import("./SearchResults"),
  (m) => m.SearchResults
);
const SearchResults = results.Component;

export function SearchBubble({ low, onClose }: { low?: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const keyboard = useKeyboardRoom();
  useEffect(() => {
    void results.warm();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className={cn(s.bubble, low && s.low)} style={low ? { bottom: `max(var(--line), ${keyboard + 10}px)` } : undefined} role="search">
        <Search size={17} strokeWidth={2.25} className={s.glass} aria-hidden="true" />
        <input
          // The button's own tap puts the reader in the box, keyboard up: this is
          // drawn inside that tap.
          autoFocus
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          placeholder="Search"
          aria-label="Search tokens, people and live rooms"
          className={s.box}
        />
        <button type="button" className={s.close} aria-label="Close the search" onClick={onClose}>
          <X size={17} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>
      {query.trim() ? <SearchResults query={query} low={low} /> : null}
    </>
  );
}
