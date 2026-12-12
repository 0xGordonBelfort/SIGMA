// The eight contract families the creator dashboard covers, and their
// per-chain state.
//
// ⚠️ THIS FILE IS AUTHORED, NOT DERIVED, AND THAT IS THE WHOLE POINT.
//
// Nothing here is computed from "does a .sol file exist", "is there a
// declare_id!", "is there a prisma column" or "is an env var set". Every one
// of those signals is present for contracts that have never been deployed, and
// several are present for contracts that do not exist in this tree at all.
// A card that infers liveness from them asserts something false.
//
// The repo used to contain the cautionary example: src/lib/tokens/
// contractRegistry.ts was the obvious place to reach for — literally a
// registry of what is deployed, with a `deployed` flag — and it carried
// stranded pre-migration program ids and a "Big Red is a stub" note long
// after both stopped being true. Nothing imported it and it was deleted
// (audit F258). Do not resurrect a hand-kept registry for these cards.
//
// ⚠️ A CHIP MAY BE DOWNGRADED AT RUNTIME, NEVER UPGRADED. If a family is
// authored "devnet" and its env var is unset in this environment, render "not
// configured here". Nothing ever becomes "live" because a string is present:
// promotion to "live" requires an actual chain read carrying an attestation,
// and NOTHING IN THIS SET WOULD PASS THAT TEST TODAY.
//
// ⚠️ KEEP THESE CARDS OUT OF THE DEMO OBJECT. loadCreatorHub() returns the
// whole getDashboardDemo() fixture when NEXT_PUBLIC_DEMO_MODE=1 — which is the
// case on sigma-beta production. These cards must never be routed through it:
// a fixture figure sitting beside a contract state would be read as equally
// real. They carry no fetched data at all, which is also the honest answer.
//
// Sourced from a six-reader sweep of programs/, contracts/, every local and
// remote ref, docs/, prisma/schema.prisma and the env files, 2026-10-09; the
// Marketing, Big Red, Gold and Fee split rows were re-read against
// docs/fee-split-pivot-2026-10-11.md (§3.1 for the devnet facts, §6 for the
// locked build) on 2026-10-16, when that build merged into this tree.
// Where a deploy is recorded but was not re-verified from the chain in the
// session that authored the row, `unverified` is true and the card says
// "per record".

/** Per-chain state, ordered worst → best. Deliberately NOT a boolean: this set
 *  contains four different things that a single "Deployed" chip would flatten
 *  into one claim, and three of them would be false. */
export type ChainState =
  | "not-built" // no source exists to deploy. Terminal, not a stage.
  | "spec-only" // a design document exists; no code on any ref.
  | "code" // source exists (possibly only on an unmerged branch); no address.
  | "devnet" // bytecode on devnet. SAY SO — never render this as "live".
  | "live" // mainnet, initialized, and the app reads it. Nothing is here yet.
  | "n/a"; // deliberately not offered on this chain. Not "pending".

export type ChainChip = {
  state: ChainState;
  /** The short line a creator reads. Required for every state — there is no
   *  implicit copy, because every one of these needs a qualifier. */
  label: string;
  /** Where the source lives when it is not in this tree, so a reader can
   *  check the claim. null when it is in this tree. */
  ref: string | null;
  /** True when the deploy is recorded in a doc or a prior session rather than
   *  read from the chain for this entry. Renders a "per record" qualifier.
   *  There is no `solana` binary on the build host, so every devnet claim
   *  below is a record, not a reading. */
  unverified: boolean;
};

/** The headline slot is a UNION, not a nullable number, so no component can
 *  reach for `value ?? 0` and print a measured-looking zero. That is not
 *  hypothetical: the Big Red pot tile does exactly that today. */
export type Headline =
  | { kind: "empty"; sentence: string }
  /** Compiled constants — facts about the contract's RULES, not measurements
   *  of this creator's token. The one legitimate way to make a not-built card
   *  substantial without inventing a figure. */
  | { kind: "facts"; lines: string[] };

export type ContractFamily = {
  key: string;
  lane: "launchpad" | "nft";
  /** null for a contract the founder has named only as a count. A null title
   *  renders "Not built" and must NOT silently substitute an inferred name. */
  title: string | null;
  subtitle: string;
  evm: ChainChip;
  solana: ChainChip;
  headline: Headline;
  /** Rendered as a muted caveat strip. Non-empty on most of these. */
  note?: string;
};

const NOT_BUILT: Omit<ChainChip, "label"> = {
  state: "not-built",
  ref: null,
  unverified: false,
};

export const CONTRACT_FAMILIES: ContractFamily[] = [
  {
    // Retitled "Pre-launch marketing" by the founder, 2026-10-17
    // (docs/pre-launch-marketing-2026-10-17.md §3.8); the key stays
    // "marketing", and the facts below keep the founder's own words
    // ("Airdrop allocation", "Airdrop window").
    key: "marketing",
    lane: "launchpad",
    title: "Pre-launch marketing",
    subtitle:
      "Mint extra supply into a pre-launch marketing allocation and pay it to the people who actually posted about your token — or, founder-curated, to the wallets you assign.",
    // The standalone sigma_marketing program on devnet is RETIRED (the
    // launchpad refuses its create path); the mechanic lives inside the
    // launchpad program. That launchpad was upgraded on devnet with it
    // (docs/pre-launch-marketing-2026-10-17.md, "Applied and deployed",
    // 2026-10-18; upgraded again 2026-11-07) — a record, not a reading here.
    solana: {
      state: "devnet",
      label: "Devnet — part of the launchpad program",
      ref: null,
      unverified: true,
    },
    // Not a gap — a decision. A v1 contract with vesting existed and was
    // DELETED rather than left as a stale twin, and the EVM write path is
    // closed server-side (400 MARKETING_SOLANA_ONLY).
    evm: { ...NOT_BUILT, label: "Deferred — Solana only for now" },
    headline: {
      kind: "facts",
      lines: [
        "Airdrop allocation 1–20% of supply, minted on top — never carved out of the curve",
        "Wallet threshold scales with allocation — five wallets per percent; miss it by the deadline and the allocation burns",
        "Airdrop window 24 hours to 21 days · 20% out per 24h free, 33% tax on the excess, paid by the launch's split",
      ],
    },
    note: "No campaigns created yet. Both settle paths burn — nothing returns to the founder.",
  },
  {
    key: "bigred",
    lane: "launchpad",
    title: "Big Red",
    subtitle:
      "Routes your dev share of the creator leg into a fund that buys back your token and adds liquidity.",
    // The asymmetry runs this way round, and it is exactly what the chips
    // exist to express: EVM has its own contract, Solana does not.
    evm: {
      state: "code",
      label: "Written, not deployed",
      ref: null,
      unverified: false,
    },
    solana: {
      state: "code",
      label: "Part of the launchpad program",
      ref: null,
      unverified: false,
    },
    headline: {
      kind: "facts",
      lines: [
        "One vault per launch, deployed per market",
        "Each fire capped at 0.5% of pool depth",
        "Auto-fire is one-shot, STANDARD-tier pools only",
      ],
    },
    note: "The dashboard fires, tops up and reclaims it on chain (the launchpad on Solana, the SigmaBigRed vault on Robinhood). A split that gives the dev 0 bps has nothing to redirect.",
  },
  {
    key: "gold",
    lane: "launchpad",
    title: "Gold",
    subtitle:
      "The holders share of your creator leg, reflected to enrolled holders — with Golden Hour as its timed waiver.",
    evm: {
      state: "code",
      label: "Written, not deployed",
      ref: null,
      unverified: false,
    },
    // sigma_gold, with the composite hook the split launch needs, was
    // redeployed to devnet on 2026-11-07 (docs/launchpad-audit-2026-11-06.md
    // §3.5 asked for it; the deployed-IDL parity gate was re-recorded green).
    // Recorded, not read from the chain here.
    solana: {
      state: "devnet",
      label: "Devnet only",
      ref: null,
      unverified: true,
    },
    headline: {
      kind: "facts",
      lines: [
        "Pays the holders share of the creator leg to enrolled holders, by balance",
        "Golden Hour waives the holders share only — one hour a day, or none at all",
        "The same hook enforces the airdrop's paper-hands rule",
      ],
    },
    note: "A holders share is set on the fee split at creation; the dashboard's Gold panel reads the chain and moves the hour.",
  },
  {
    key: "bagwork",
    lane: "launchpad",
    title: "Bagwork",
    subtitle:
      "Rules that follow the wallet, not the pool: a tax on movement and a throttle on the way out.",
    evm: {
      state: "code",
      label: "Written, not deployed",
      ref: null,
      unverified: false,
    },
    solana: {
      state: "devnet",
      label: "Devnet only",
      ref: null,
      unverified: true,
    },
    headline: {
      kind: "facts",
      lines: [
        "Reflection tax on every movement; throttle on every movement OUT",
        "The 20% wall applies only above $1,000 of live-valued holdings",
        "The 24h window runs from your LAST outflow, not your first",
      ],
    },
    note: "Not the Bag Work hiring board — that is a different contract, and it is deployed.",
  },
  {
    key: "split",
    lane: "launchpad",
    title: "Fee split",
    subtitle:
      "Your creator leg, divided at creation across a team wallet, you and your holders — locked forever.",
    // Written across the launchpad, the DEX, sigma_gold and the EVM curve
    // (docs/fee-split-pivot-2026-10-11.md §6). The Solana programs carrying it
    // were redeployed to devnet (2026-10-17, again 2026-11-07), and every
    // launch on beta is created with a split. The EVM curve is not deployed.
    solana: { state: "devnet", label: "Devnet only", ref: null, unverified: true },
    evm: { state: "code", label: "Written, not deployed", ref: null, unverified: false },
    headline: {
      kind: "facts",
      lines: [
        "Three whole-bps sliders summing to the creator leg — no setter, no admin key",
        "Gold = the holders share; Big Red = the dev share's redirect; the team share needs a wallet",
        "Applied on every venue as a ratio of that venue's creator leg — Sigma's leg untouched",
      ],
    },
    note: "The scrapped rebate kind is gone: nothing names it on chain, in the contracts or in this app.",
  },
  {
    key: "nft404",
    lane: "nft",
    title: "404",
    subtitle: "Hybrid token-and-NFT, with a limiter on how fast a holder can sell out.",
    // Both chains are the same state here, and the card must not imply they
    // differ. The transfer-hook design was abandoned because Token-2022
    // stores one hook per mint and three other contracts already want it.
    evm: { state: "spec-only", label: "Design only", ref: null, unverified: false },
    solana: { state: "spec-only", label: "Design only", ref: null, unverified: false },
    headline: {
      kind: "empty",
      sentence: "Design only — nothing built, nothing deployed.",
    },
    note: "Being specced in another window. The marketplace's 404 category is an art classifier, not a peg.",
  },
  {
    key: "nftdrops",
    lane: "nft",
    // Confirmed by the founder 2026-10-09 as one of the two unnamed NFT
    // contracts. It was previously surfaced as a footnote precisely because
    // guessing would have put a deployed-looking card under a name he had
    // not given it — now it has one.
    title: "NFT Drops",
    subtitle:
      "Your own collection: fixed supply, your mint price, minted straight to collectors.",
    // ⚠️ 2026-11-10 — the app now deploys contracts/evm/SigmaBasicNFT.sol
    // (ERC-721 + ERC-2981), not SigmaNFTCollection.sol: the creator deploys
    // it from the create console with their own embedded wallet, per
    // collection, so there is no single address to show here and the state
    // stays "code" (no Sigma-owned deployment exists). The fee line was 5%;
    // both contracts take 1% (PLATFORM_MINT_FEE_BPS = 100, founder
    // 2026-11-10). docs/evm-nft-mint-2026-11-10.md.
    evm: {
      state: "code",
      label: "Creator-deployed per collection",
      ref: null,
      unverified: false,
    },
    // The Solana path is Metaplex Core (mpl-core) collections and assets
    // with the royalty declared to Sigma's royalty program
    // (docs/nft-mint-path-2026-11-09.md): live on devnet, and the first beta
    // mint landed 2026-11-10. Recorded, not read from the chain here.
    solana: {
      state: "devnet",
      label: "Devnet — Metaplex Core collections",
      ref: null,
      unverified: true,
    },
    headline: {
      kind: "facts",
      lines: [
        "Fixed max supply, set once at deploy",
        // SIGMA_NFT_MINT_FEE_BPS (src/lib/solana/nftCore.ts) and
        // PLATFORM_MINT_FEE_BPS (contracts/evm/SigmaNFTCollection.sol), both
        // 100 bps — the founder's 1% on both chains, 2026-11-10.
        "1% platform fee on each mint",
        "Robinhood Chain and Ethereum — one contract (SigmaBasicNFT)",
      ],
    },
    // ⚠️ THIS CARD MUST NOT SHOW A MINTED COUNT, FLOOR, VOLUME OR REVENUE.
    // It carries no fetched data (see the header), and the marketplace
    // figures on beta are DEMO_MODE fixtures. "0 minted" would be
    // indistinguishable from a collection nobody bought.
    note: "Solana collections are created and minted from the app on devnet. On Robinhood and Ethereum, creators deploy and buyers mint from the app (create console, collection page); claim is on the creator's panel. Freeze and setBaseURI have no caller yet.",
  },
  {
    key: "nft3",
    lane: "nft",
    // Named by the founder 2026-10-11: "the standard Sigma NFT contract".
    //
    // ⚠️ POSSIBLE DUPLICATE OF THE CARD ABOVE — FLAGGED, NOT SILENTLY MERGED.
    // The "NFT Drops" card is backed by contracts/evm/SigmaNFTCollection.sol,
    // which by any plain reading IS the standard Sigma NFT contract, and
    // "NFT Drops" was a name I invented rather than one the founder gave.
    // So either:
    //   (a) these are ONE contract, and the right fix is to delete this entry
    //       and retitle "NFT Drops" to "Standard NFT" — leaving the third
    //       slot genuinely unnamed again; or
    //   (b) the standard contract is a separate, not-yet-written generic
    //       collection contract, and both entries are correct as they stand.
    // Resolving this is one word from the founder. It is written out rather
    // than guessed because a placeholder that looks settled is exactly how a
    // wrong name becomes permanent.
    title: "Standard NFT",
    subtitle:
      "The standard Sigma collection contract — the default any creator deploys.",
    evm: { ...NOT_BUILT, label: "Not built" },
    solana: { ...NOT_BUILT, label: "Not built" },
    headline: { kind: "empty", sentence: "Not built." },
    note: "May be the same contract as NFT Drops — needs confirming before either card is relied on.",
  },
];
