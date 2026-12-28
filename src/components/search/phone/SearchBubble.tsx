"use client";

// The search of the phone's top row. The round button after the mark grows into it.
//
// Founder, 2026-12-27: "if the user hit[s] the search button that [live bubble]
// disappears and the search bubble takes it[s] place". Closed, the live bubble is back.
//
// What it finds stands under the row as soon as something is typed (SearchResults);
// before that the page under it stays as it is.

import { useEffect, useState } from "react";
import { Search, X } from "lucide-react";
import { warmableLazy } from "@/components/dock/warmableLazy";
import s from "./search.module.css";

const results = warmableLazy<typeof import("./SearchResults"), { query: string }>(
  () => import("./SearchResults"),
  (m) => m.SearchResults
);
const SearchResults = results.Component;

export function SearchBubble({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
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
      <div className={s.bubble} role="search">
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
      {query.trim() ? <SearchResults query={query} /> : null}
    </>
  );
}
