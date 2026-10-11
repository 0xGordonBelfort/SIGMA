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
// The repo already contains the cautionary example: src/lib/contracts/
// contractRegistry.ts is the obvious place to reach for — it is literally the
// registry of what is deployed and it has a `deployed` flag — and its Big Red
// entry sets `deployed: true` against an ORPHAN FORK id, citing a path that
// was deleted. An implementer who wires these cards to it ships a dashboard
// claiming Big Red is live. Do not.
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
// remote ref, docs/, prisma/schema.prisma and the env files, 2026-10-09.
// Where a deploy is recorded but was not re-verified from the chain in that
// session, `unverified` is true and the card says "per record".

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
   *  check the claim. null when it is in main. */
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
    key: "marketing",
    lane: "launchpad",
    title: "Marketing",
    subtitle:
      "Mint extra supply into a marketing pot, then pay it to the people who actually posted about your token.",
    // Deployed on devnet with its config initialized — and still zero
    // campaigns ever created. "Most built" and "most readable" are opposites
    // in this set.
    solana: {
      state: "devnet",
      label: "Devnet only",
      ref: "feat/marketing-allocation",
      unverified: true,
    },
    // Not a gap — a decision. A v1 contract with vesting existed and was
    // DELETED rather than left as a stale twin, and the EVM write path is
    // closed server-side (400 MARKETING_SOLANA_ONLY).
    evm: { ...NOT_BUILT, label: "Deferred — Solana only for now" },
    headline: {
      kind: "facts",
      lines: [
        "Up to 20% extra supply, minted on top — never carved out of the curve",
        "100 unique wallets unlock claims, or the pot sweeps back to you",
        "7-day claim window · 20% out per 24h free, 33% tax after",
      ],
    },
    note: "No campaigns created yet. Lives on an unmerged branch — not in this build.",
  },
  {
    key: "bigred",
    lane: "launchpad",
    title: "Big Red",
    subtitle:
      "Routes your creator fee into a fund that buys back your token and adds liquidity.",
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
    note: "The app cannot fire it: no instruction builder and no ABI write path exist.",
  },
  {
    key: "gold",
    lane: "launchpad",
    title: "Gold",
    subtitle:
      "Holder rewards with a timed launch window — the contract behind Golden Hour.",
    evm: {
      state: "code",
      label: "Written, not deployed",
      ref: "feat/marketing-allocation",
      unverified: false,
    },
    solana: {
      state: "code",
      label: "Localnet only",
      ref: "feat/marketing-allocation",
      unverified: true,
    },
    headline: {
      kind: "empty",
      sentence: "Not wired to any launch yet.",
    },
    // The standing Golden Hour column is NOT this contract, and conflating
    // them is how the dashboard ends up implying a launch is running on a
    // program that does not exist in this build.
    note: "The Golden Hour toggle on a launch is a flag only — it sets no on-chain behaviour.",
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
      ref: "claude/bagwork-*",
      unverified: false,
    },
    solana: {
      state: "devnet",
      label: "Devnet only",
      ref: "claude/bagwork-*",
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
    key: "cashback",
    lane: "launchpad",
    title: "Cashback",
    subtitle: "A fee rebate to holders.",
    evm: { ...NOT_BUILT, label: "Not built" },
    solana: { ...NOT_BUILT, label: "Not built" },
    headline: {
      // ⚠️ THIS WORDING IS PINNED BY A GATE. scripts/verify-fee-invariants.ts
      // §4c asserts these exact phrases appear in the Cashback copy, and the
      // whole script's premise is that no program implements cashback.
      // Reword it and the gate fails — correctly.
      kind: "empty",
      sentence: "Not active. No launchpad program pays cashback — nothing is streamed.",
    },
    note: "The toggle on a launch records intent only.",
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
      "Your own ERC-721 collection: fixed supply, your mint price, minted straight to collectors.",
    evm: {
      state: "code",
      label: "Written, not deployed",
      ref: null,
      unverified: false,
    },
    // No Solana mint program exists under programs/, and no Metaplex,
    // Bubblegum or account-compression dependency appears anywhere.
    solana: { ...NOT_BUILT, label: "Not built" },
    headline: {
      kind: "facts",
      lines: [
        "Fixed max supply, set once at deploy",
        "5% platform fee on each mint",
        "Robinhood Chain (4663) — Ethereum uses the same contract",
      ],
    },
    // ⚠️ THIS CARD MUST NOT SHOW A MINTED COUNT, FLOOR, VOLUME OR REVENUE.
    // No collection has ever been deployed, NEXT_PUBLIC_COLLECTIONS_ONCHAIN is
    // unset so every on-chain Collection column is null by construction, and
    // the marketplace figures on beta are DEMO_MODE fixtures. "0 minted" would
    // be indistinguishable from a deployed collection nobody bought.
    note: "No collection deployed yet, and the app has read-only access — mint, claim and freeze have no caller.",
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
