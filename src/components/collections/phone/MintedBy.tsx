"use client";

// Who minted a collection, and how many each. It is what the server has: nobody writes down
// where a piece goes after that, so they are never called its holders. The first few stand on
// its page, and everybody in a drawer.

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { count } from "@/components/diamonds/phone/Collections";
import m from "@/components/diamonds/phone/market.module.css";
import { BadgeRow, type UserBadge } from "@/components/org/BadgeIcon";
import p from "@/components/pools/phone/pools.module.css";
import people from "@/components/profile/phone/people.module.css";
import { TallSheet } from "@/components/profile/phone/TallSheet";
import { ReadAgain, WaitingRows } from "@/components/token/phone/TabParts";
import { useRead } from "@/components/token/phone/useRead";
import { Avatar } from "@/components/ui/Avatar";
import { cn } from "@/lib/utils";
import s from "./collection.module.css";
import type { Made } from "./made";
import { partText } from "./pieces";

const FEW = 5;
/** All the server answers with at once. */
const MOST = 200;

export interface Minter {
  identity: { handle: string | null; displayName: string | null; avatarUrl: string | null; wallet: string | null; badges: UserBadge[]; href: string | null };
  owned: number;
  ownedPct: number;
}

interface Answer {
  holders: { holders: Minter[]; total: number };
  /** They could not be counted. */
  error?: string;
}

const short = (wallet: string) => `${wallet.slice(0, 4)}\u2026${wallet.slice(-4)}`;

function MinterRow({ one: { identity, owned, ownedPct } }: { one: Minter }) {
  const { handle, displayName, avatarUrl, wallet, badges, href } = identity;
  const name = handle ? `@${handle}` : wallet ? short(wallet) : "Somebody";
  const inside = (
    <>
      <Avatar src={avatarUrl} alt={handle ?? name} size={38} />
      <span className={p.rowWords}>
        <span className={cn(p.rowName, s.who)}>
          <span className="truncate">{name}</span>
          {badges.length > 0 ? <BadgeRow badges={badges} size={14} max={2} /> : null}
        </span>
        {displayName ? <span className={p.rowUnder}>{displayName}</span> : null}
      </span>
      <span className={p.rowRight}>
        <span className={p.rowFigure}>{count(owned)}</span>
        <span className={p.rowUnder}>{partText(ownedPct)}</span>
      </span>
    </>
  );
  return href ? (
    <Link href={href} className={p.row}>
      {inside}
    </Link>
  ) : (
    <div className={p.row}>{inside}</div>
  );
}

export const MinterRows = ({ rows }: { rows: readonly Minter[] }) => (
  <div className={p.rows} style={{ marginTop: 2 }}>
    {rows.map((one, i) => (
      <MinterRow key={one.identity.wallet ?? one.identity.handle ?? i} one={one} />
    ))}
  </div>
);

/** The first `take` of them, the most pieces first. Another `turn` counts them again. */
function useMinters(id: string, take: number, turn: number, made: Made | null) {
  const { data, loading, failed, reload } = useRead<Answer>(made ? null : `/api/marketplace/collections/${encodeURIComponent(id)}/holders?take=${take}`);
  const asked = made === null;
  useEffect(() => {
    if (asked && turn > 0) reload();
  }, [asked, turn, reload]);
  const { holders, total } = made?.minters ?? data?.holders ?? { holders: [], total: 0 };
  return { rows: holders.slice(0, take), total, loading, lost: failed || !!data?.error, reload };
}

export function MintedBy({ id, turn, made }: { id: string; turn: number; made: Made | null }) {
  const [all, setAll] = useState(false);
  const { rows, total, loading, lost, reload } = useMinters(id, FEW, turn, made);
  if (!loading && !lost && rows.length === 0) return null;
  return (
    <section aria-label="Minted by">
      {total > rows.length ? (
        <button type="button" className={cn(m.label, s.all)} aria-haspopup="dialog" onClick={() => setAll(true)}>
          Minted by
          <span>
            {count(total)}
            <ChevronRight size={16} strokeWidth={2.2} aria-hidden="true" />
          </span>
        </button>
      ) : (
        <p className={m.label}>Minted by</p>
      )}
      {loading ? (
        <div className={s.waits}>
          <WaitingRows rows={2} />
        </div>
      ) : lost ? (
        <ReadAgain onAgain={reload} />
      ) : (
        <MinterRows rows={rows} />
      )}
      {all ? <Everybody id={id} made={made} onClose={() => setAll(false)} /> : null}
    </section>
  );
}

function Everybody({ id, made, onClose }: { id: string; made: Made | null; onClose: () => void }) {
  const { rows, loading, lost, reload } = useMinters(id, MOST, 0, made);
  return (
    <TallSheet label="Minted by" over={<h2 className={people.title}>Minted by</h2>} onClose={onClose}>
      <div className={s.inSheet}>{loading ? <WaitingRows rows={7} /> : lost ? <ReadAgain onAgain={reload} /> : <MinterRows rows={rows} />}</div>
    </TallSheet>
  );
}
