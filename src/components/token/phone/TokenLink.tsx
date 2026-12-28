"use client";

// The door to TokenLinkPage. It is fetched on a phone alone: the desktop's trading page stands at
// the same addresses.

import dynamic from "next/dynamic";
import { PhoneWait } from "@/components/ui/PhoneWait";

export const TokenLink = dynamic(() => import("./TokenLinkPage").then((m) => m.TokenLinkPage), { ssr: false, loading: () => <PhoneWait /> });
