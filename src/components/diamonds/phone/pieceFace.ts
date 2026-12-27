// A collection's pieces: what each is called, and how those with no picture of their own
// differ from one another.

import type { Face } from "./types";

export const pieceNo = (n: number) => `#${String(n).padStart(4, "0")}`;

const SKINS = ["#e8b88a", "#c98f63", "#d9a06b", "#f1c9a5", "#8d5a3a", "#7dd3fc", "#a3e635"];
const HATS = ["#4ade80", "#facc15", "#fb7185", "#38bdf8", "#e5e7eb", "#a78bfa", "#f97316", "#15131f"];
const TIES = ["#e2e8f0", "#4ade80", "#fb7185", "#facc15", "#38bdf8"];
const KINDS = ["cap", "crown", "hood", "cap"] as const;
const EYES = ["dots", "shades", "dots", "beam"] as const;

export function pieceFace(face: Face, n: number): Face {
  const [a, b] = n % 2 === 0 ? face.wash : [face.wash[1], face.wash[0]];
  const turned = { ...face, wash: [a, b] as [string, string] };
  if (face.kind === "card" || face.kind === "waves") return { ...turned, tie: n % 3 === 0 ? face.tie : TIES[n % TIES.length], disc: n % 4 === 0 ? HATS[n % HATS.length] : face.disc };
  return { ...turned, skin: SKINS[(n * 5) % SKINS.length], hat: HATS[(n * 3) % HATS.length], tie: TIES[(n * 7) % TIES.length], kind: KINDS[n % KINDS.length], eyes: EYES[(n >> 1) % EYES.length] };
}
