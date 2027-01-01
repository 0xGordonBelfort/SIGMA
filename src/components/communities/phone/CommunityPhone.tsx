"use client";

// The phone's community room and the coin's page, each fetched only where it is shown: the
// desktop's stand at the same addresses (see alerts/phone/AlertsPhone).

import dynamic from "next/dynamic";
import { PhoneGround } from "@/components/feed/home/PhoneGround";

export const CommunityRoomPhone = dynamic(() => import("./Room").then((m) => m.Room), { loading: PhoneGround });
export const CoinPagePhone = dynamic(() => import("./CoinPage").then((m) => m.CoinPage), { loading: PhoneGround });
