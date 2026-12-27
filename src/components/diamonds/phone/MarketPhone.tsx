"use client";

// The phone's marketplace and its waiting page, fetched only where they are shown. The
// desktop's marketplace stands at the same address, and what these two bring along, the
// app's own typeface first of all, would change the letters on it.
//
// Each import stands inside its own `dynamic(...)`: that is how the server knows which
// styles to send with a page it draws.

import dynamic from "next/dynamic";
import { PhoneGround } from "@/components/feed/home/PhoneGround";

/** While it is on its way the route's own waiting page stays (loading.tsx). */
export const MarketPhone = dynamic(() => import("./MarketHome").then((m) => m.MarketHome));

export const MarketPhoneFrame = dynamic(() => import("./MarketFrame").then((m) => m.MarketFrame), { loading: PhoneGround });

/** The page itself, ahead of its turn. */
export const fetchMarketPhone = () => void import("./MarketHome");
