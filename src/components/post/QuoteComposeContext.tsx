"use client";

// Tiny context so any PostCard in the tree can ask the AppShell to open the
// composer in "quote post" mode without prop-drilling.
import { createContext, useContext } from "react";
import type { PostCardData } from "@/components/post/PostCard";

export interface QuoteCompose {
  openQuoteModal: (post: PostCardData) => void;
}

const Ctx = createContext<QuoteCompose | null>(null);

export function QuoteComposeProvider({
  value,
  children,
}: {
  value: QuoteCompose;
  children: React.ReactNode;
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useQuoteCompose() {
  return useContext(Ctx);
}
