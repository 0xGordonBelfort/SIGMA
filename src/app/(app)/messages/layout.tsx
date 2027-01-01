// The frame around a conversation: the desktop's three columns (MessagesColumns),
// nothing on a phone.
import type { ReactNode } from "react";
import { likelyPhone } from "@/lib/likelyPhone";
import { MessagesColumns } from "./MessagesColumns";

export default async function MessagesLayout({ children }: { children: ReactNode }) {
  return <MessagesColumns likelyPhone={await likelyPhone()}>{children}</MessagesColumns>;
}
