"use client";

// The phone's leaderboard and its waiting page, fetched only where they are shown: the
// desktop's stands at the same address, and what these bring along would change it (see
// diamonds/phone/MarketPhone).
//
// Each import stands inside its own `dynamic(...)`: that is how the server knows which
// styles to send with a page it draws.

import dynamic from "next/dynamic";
import { PhoneGround } from "@/components/feed/home/PhoneGround";

/** While it is on its way the route's own waiting page stays (loading.tsx). */
export const BoardPhone = dynamic(() => import("./BoardHome").then((m) => m.BoardHome));

export const BoardPhoneFrame = dynamic(() => import("./BoardFrame").then((m) => m.BoardFrame), { loading: PhoneGround });

/** The page itself, ahead of its turn. */
export const fetchBoardPhone = () => void import("./BoardHome");
