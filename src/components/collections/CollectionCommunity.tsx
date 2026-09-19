"use client";

// The community half of a collection's page.
//
// Reuses ChatRoom against the room key `col-<collectionId>` rather than
// building a second chat: the room API already dispatches on a key prefix
// (c- community, p- presale, sq- frat, market), so a collection room is one
// more branch in that parser and zero new tables.
//
// ⚠️ NOT TOKEN-GATED, DELIBERATELY, AND WORTH READING BEFORE "FIXING".
//   The obvious gate for a collection room is "holds an item from this
//   collection". That reads the Mint catalog — and no mint adapter is wired
//   yet (no ERC-721 source, no provisioned Solana tree), so the catalog is
//   empty for every collection. A holder gate today would refuse EVERY user
//   including the creator, which is the pre-flight-guard-breaks-the-feature
//   shape this codebase has been bitten by repeatedly.
//   So the room is open, and it says so rather than implying a gate that is
//   not there. The gate lands with minting, from Mint rows, not before.

import { ChatRoom } from "@/components/chat/ChatRoom";

export function CollectionCommunity({
  collectionId,
  name,
}: {
  collectionId: string;
  name: string;
}) {
  return (
    <section aria-label={`${name} community`}>
      <div className="mb-2.5 flex items-baseline gap-2">
        <h2 className="text-[13px] font-bold uppercase tracking-wide text-white">
          Community
        </h2>
        <span className="text-[11px] text-ink-500">
          Open to everyone while minting is being wired up
        </span>
      </div>
      {/* Empty cast: `cast` seeds DEMO speakers (cast[0] is the room's
          founder voice in the fixture rooms). A real collection room has real
          participants from the API, so seeding it would put fabricated
          messages in a creator's community. */}
      <ChatRoom roomKey={`col-${collectionId}`} roomName={name} cast={[]} />
    </section>
  );
}
