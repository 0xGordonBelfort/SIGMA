// What stands in the server's place on a practice run (token/phone/practice, development only):
// a collection's pieces and its people, made up, and its row, which changes with nothing sent.

import type { CollectionVM } from "@/lib/collections/types";
import type { Minter } from "./MintedBy";
import type { PieceRow } from "./pieces";

export interface Made {
  pieces: (skip: number, take: number) => { total: number; items: PieceRow[] };
  minters: { holders: Minter[]; total: number };
  change: (next: Partial<CollectionVM>) => void;
  /** Its pieces are made from its layers. */
  generated: boolean;
  generate: () => void;
}
