"use client";

// Tiny context so anything in the tree can ask the AppShell to open the global
// composer — either a fresh post (`openCompose`, same action as the compose FAB
// + the mobile bottom-nav Σ button) or in "quote post" mode (`openQuoteModal`)
// — without prop-drilling.
import { createContext, useContext } from "react";
import type { PostCardData } from "@/components/post/PostCard";

export interface QuoteCompose {
  /** Open the composer for a brand-new post. */
  openCompose: () => void;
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
