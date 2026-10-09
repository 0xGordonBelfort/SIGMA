"use client";

// The eight contract families, one compact cue card each.
//
// Every state on this surface is AUTHORED in lib/dashboard/contractFamilies.ts
// and nothing is fetched. That is not a stub — it is the honest shape. Six of
// the eight have nothing on chain a creator could read, and the two that are
// deployed are on devnet, on unmerged branches, with zero campaigns and zero
// mints between them. A panel that fetched would be fetching nothing.
//
// ⚠️ SIX HONEST "NOT BUILT" CARDS LOOK LIKE A BROKEN DASHBOARD, and the
// temptation runs in both directions. Do not dress them up — no progress
// bars, no "coming soon", no percentage-complete rings, no greyed-out
// placeholder figures that read as measurements. And do not hide them: the
// founder asked for all eight precisely so the set is visible. The
// compiled-constants line (Headline "facts") is the one legitimate way to
// make a not-built card substantial, because those are facts about the
// contract's RULES rather than measurements of this creator's token.
import { cn } from "@/lib/utils";
import {
  CONTRACT_FAMILIES,
  type ChainChip,
  type ChainState,
  type ContractFamily,
} from "@/lib/dashboard/contractFamilies";

/** Chip colour by state. Only "live" earns green, and nothing is live yet —
 *  the green branch exists so the first real deploy does not need a design
 *  decision, not because anything reaches it today. */
const CHIP: Record<ChainState, string> = {
  live: "border-green-400/40 text-green-300",
  devnet: "border-amber-400/35 text-amber-300",
  code: "border-[#3a4038] text-ink-300",
  "spec-only": "border-[#3a4038] text-ink-400",
  "not-built": "border-[#2a2e2a] text-ink-500",
  "n/a": "border-[#2a2e2a] text-ink-500",
};

function ChainRow({ chain, chip }: { chain: "EVM" | "Solana"; chip: ChainChip }) {
  return (
    <div className="flex items-start gap-2 text-[11px]">
      <span className="w-[54px] shrink-0 pt-0.5 font-bold uppercase tracking-wide text-ink-500">
        {chain}
      </span>
      {/* ⚠️ NO `truncate` HERE. These labels ARE the claim — a clipped
          "Devnet · mainnet not deplo…" can be read as anything, including
          the opposite. The chip wraps to a second line instead; a taller
          card is cheaper than an ambiguous deploy state. */}
      <span
        className={cn(
          "inline-flex min-w-0 items-center rounded-md border px-1.5 py-0.5 text-left font-semibold leading-snug",
          CHIP[chip.state]
        )}
      >
        {chip.label}
      </span>
      {chip.unverified && (
        // The build host has no `solana` binary, so a recorded deploy is a
        // record and not a reading. Say which it is.
        <span className="shrink-0 pt-0.5 text-[10px] text-ink-600" title="Recorded, not re-read from chain">
          per record
        </span>
      )}
    </div>
  );
}

function FamilyCard({ family }: { family: ContractFamily }) {
  const unnamed = family.title == null;
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-xl border p-3",
        // A not-yet-named contract reads quieter than a built one, through
        // the border alone — not through a different fill, which would
        // reintroduce the two-tone the one-tone pass removed.
        unnamed ? "border-[#1d211d]" : "border-[#232723]"
      )}
    >
      <div className="min-w-0">
        <h4
          className={cn(
            "truncate text-[13px] font-black",
            unnamed ? "text-ink-500" : "text-white"
          )}
        >
          {/* No inferred name. The founder named three NFT contracts and gave
              one of them a name; the other two genuinely have none, and
              putting a plausible label here would be inventing his roadmap. */}
          {family.title ?? "Unnamed"}
        </h4>
        <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-ink-500">
          {family.subtitle}
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <ChainRow chain="EVM" chip={family.evm} />
        <ChainRow chain="Solana" chip={family.solana} />
      </div>

      {family.headline.kind === "facts" ? (
        <ul className="flex flex-col gap-1">
          {family.headline.lines.map((l) => (
            <li key={l} className="flex gap-1.5 text-[11px] leading-snug text-ink-400">
              <span aria-hidden className="shrink-0 text-ink-600">
                ·
              </span>
              <span className="min-w-0">{l}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] font-semibold leading-snug text-ink-400">
          {family.headline.sentence}
        </p>
      )}

      {family.note && (
        <p className="mt-auto pt-0.5 text-[10px] leading-snug text-ink-600">{family.note}</p>
      )}
    </div>
  );
}

export function ContractFamiliesPanel() {
  const launchpad = CONTRACT_FAMILIES.filter((f) => f.lane === "launchpad");
  const nft = CONTRACT_FAMILIES.filter((f) => f.lane === "nft");
  return (
    <div className="space-y-4">
      <section>
        <h3 className="mb-2 text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
          Launchpad contracts
        </h3>
        {/* Compact categories, not stretched rows: four up at xl so five cards
            fill a row and a half rather than running the width of the page. */}
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {launchpad.map((f) => (
            <FamilyCard key={f.key} family={f} />
          ))}
        </div>
      </section>

      <section>
        <h3 className="mb-2 text-[13px] font-bold uppercase tracking-[0.08em] text-[#c9d1c9]">
          NFT contracts
        </h3>
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {nft.map((f) => (
            <FamilyCard key={f.key} family={f} />
          ))}
        </div>
      </section>

      {/* ⚠️ A NINTH CONTRACT-SHAPED THING EXISTS AND IS NOT ONE OF THE EIGHT.
          contracts/evm/SigmaNFTCollection.sol is a real, code-complete,
          undeployed ERC-721 creator drop — 202 lines, OZ ERC721, Robinhood
          Chain 4663 — with no app write path at all (the only ABI the app
          holds for it is read-only). It is not the 404 and it was not one of
          the three NFT contracts named. Surfaced here rather than silently
          filed as one of the two unnamed slots, because guessing would put a
          deployed-looking card under a name the founder did not give it. */}
      <p className="text-[10px] leading-snug text-ink-600">
        Also on disk: <span className="text-ink-500">SigmaNFTCollection.sol</span>, a
        finished ERC-721 creator drop for Robinhood Chain — undeployed, and not one of
        the eight above. Say the word if it is one of the two unnamed NFT contracts.
      </p>
    </div>
  );
}
