"use client";

// A collection's pieces on its page, three to a row, more of them as the page is scrolled.

import { useEffect, useRef } from "react";
import m from "@/components/diamonds/phone/market.module.css";
import { Art } from "@/components/diamonds/phone/parts";
import { pieceFace, pieceNo } from "@/components/diamonds/phone/pieceFace";
import type { Collection } from "@/components/diamonds/phone/types";
import { ReadAgain } from "@/components/token/phone/TabParts";
import s from "./collection.module.css";
import type { Made } from "./made";
import { usePieces } from "./usePieces";

/** `minted`: how many the page says there are, for the room they will take. `turn`: some have
 *  been minted here since. */
export function PieceGrid({ one, minted, turn, made }: { one: Collection; minted: number; turn: number; made: Made | null }) {
  const id = one.real?.id;
  // Before anything is minted there is nothing to see but for whoever made it.
  const pool = minted === 0;
  const { rows, total, failed, more } = usePieces(id ? `/api/collections/${id}/${pool ? "generate" : "minted"}` : null, turn, made);
  const end = useRef<HTMLSpanElement>(null);
  const goesOn = total === null || rows.length < total;
  useEffect(() => {
    const node = end.current;
    if (!node || failed) return;
    const io = new IntersectionObserver((seen) => seen.some((it) => it.isIntersecting) && more());
    io.observe(node);
    return () => io.disconnect();
  }, [more, failed, goesOn]);
  // Nobody is told of a pool that is not there, or that it could not be looked for.
  if (pool && rows.length === 0) return null;
  const title = pool ? "Pieces" : "Newest pieces";
  const coming = total === null ? Math.min(minted, 9) : goesOn ? 3 : 0;
  return (
    <section aria-label={title}>
      <p className={m.label} style={{ marginBottom: 8 }}>
        {title}
      </p>
      <div className={s.run}>
        <div className={m.pieces}>
          {rows.map(({ id: key, n, imageUrl }) => (
            <span key={key} className={m.piece}>
              {/* One whose own picture is not made yet has the collection's. */}
              <Art face={made ? pieceFace(one.face, n ?? 0) : one.face} imageUrl={imageUrl ?? (made ? null : one.imageUrl)} />
              {n === null ? null : <span className={m.pieceNo}>{pieceNo(n)}</span>}
            </span>
          ))}
          {failed ? null : Array.from({ length: coming }, (_, i) => <span key={`coming ${i}`} className={s.coming} />)}
        </div>
        {goesOn ? <span ref={end} className={s.end} aria-hidden="true" /> : null}
      </div>
      {failed ? <ReadAgain onAgain={more} /> : null}
    </section>
  );
}
