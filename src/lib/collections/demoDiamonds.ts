// Diamonds landing — demo rows for the TRENDING DIAMONDS rail: individual
// marketplace diamonds (tier + serial + floor), not collections. Every row is
// { demo: true } so cards celebrate locally and never write.

import type { UserBadge } from "@/components/org/BadgeIcon";

const GOLD_CHECK: UserBadge = {
  kind: "FOUNDER",
  orgSlug: "_verified",
  orgName: "Verified",
  badgeUrl: null,
  goldCheck: true,
};
const DELTA: UserBadge = { kind: "DELTA", orgSlug: "sigma", orgName: "Sigma", badgeUrl: null };

export interface DiamondItemVM {
  id: string;
  /** "Gold Diamond #0042" */
  name: string;
  tier: "gold" | "blue" | "green";
  serial: number;
  /** Floor price, SOL display units. */
  floorSol: number;
  hearts: number;
  diamonds: number;
  creator: {
    username: string;
    displayName?: string | null;
    avatarUrl: string | null;
    badges: UserBadge[];
  };
  viewerIsCreator: boolean;
  demo?: boolean;
}

function seller(username: string, badges: UserBadge[] = []) {
  return { username, displayName: username, avatarUrl: null, badges };
}

export function demoDiamonds(): DiamondItemVM[] {
  return [
    { id: "demo-d1", name: "Gold Diamond #0042", tier: "gold", serial: 42, floorSol: 3.2, hearts: 512, diamonds: 512, creator: seller("diamondhands", [GOLD_CHECK, DELTA]), viewerIsCreator: false, demo: true },
    { id: "demo-d2", name: "Blue Diamond #0339", tier: "blue", serial: 339, floorSol: 1.45, hearts: 388, diamonds: 388, creator: seller("modteam", [GOLD_CHECK]), viewerIsCreator: false, demo: true },
    { id: "demo-d3", name: "Green Diamond #1204", tier: "green", serial: 1204, floorSol: 0.62, hearts: 296, diamonds: 296, creator: seller("gigabrain", [GOLD_CHECK, DELTA]), viewerIsCreator: false, demo: true },
    { id: "demo-d4", name: "Gold Diamond #0007", tier: "gold", serial: 7, floorSol: 5.8, hearts: 841, diamonds: 841, creator: seller("vaultkeeper"), viewerIsCreator: false, demo: true },
    { id: "demo-d5", name: "Blue Diamond #0871", tier: "blue", serial: 871, floorSol: 1.12, hearts: 205, diamonds: 205, creator: seller("pixelwitch"), viewerIsCreator: false, demo: true },
    { id: "demo-d6", name: "Green Diamond #0033", tier: "green", serial: 33, floorSol: 0.95, hearts: 173, diamonds: 173, creator: seller("dotmatrix", [GOLD_CHECK]), viewerIsCreator: false, demo: true },
    { id: "demo-d7", name: "Gold Diamond #0777", tier: "gold", serial: 777, floorSol: 4.2, hearts: 654, diamonds: 654, creator: seller("globaldegen"), viewerIsCreator: false, demo: true },
    { id: "demo-d8", name: "Blue Diamond #0100", tier: "blue", serial: 100, floorSol: 2.05, hearts: 447, diamonds: 447, creator: seller("wickpriest", [GOLD_CHECK, DELTA]), viewerIsCreator: false, demo: true },
  ];
}
