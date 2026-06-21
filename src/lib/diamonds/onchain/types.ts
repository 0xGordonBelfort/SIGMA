// Minimal Digital Asset Standard (DAS) shapes — only the fields the diamonds read layer
// consumes. Full DAS responses carry far more; we narrow to what we use. Standalone.
import type { DiamondTier } from "@/lib/diamonds/tiers";

export interface DasAttribute {
  trait_type: string;
  value: string | number;
}

export interface DasAsset {
  id: string; // the asset id (base58)
  ownership: { owner: string; delegate?: string | null };
  grouping?: { group_key: string; group_value: string }[];
  content?: {
    json_uri?: string;
    metadata?: { name?: string; attributes?: DasAttribute[]; animation_url?: string };
    // Helius returns `links` as an OBJECT (the canonical Metaplex DAS spec types it as an
    // ARRAY) — this layer is Helius-shaped per design D4. `animation_url` is NOT guaranteed
    // here by the spec, so the mapper also falls back to metadata + files[] below.
    links?: { image?: string; animation_url?: string };
    // Animated media commonly lives in files[] (mime "video/mp4") rather than links.
    files?: { uri?: string; cdn_uri?: string; mime?: string }[];
  };
  compression?: { compressed: boolean; tree?: string; leaf_id?: number };
}

export interface DasAssetList {
  total: number;
  limit: number;
  page: number;
  items: DasAsset[];
}

// The merkle proof bundle needed to transfer a compressed NFT (Vault win + settlement,
// wired in Phase 2/3).
export interface DasAssetProof {
  proof: string[];
  root: string;
  tree_id: string;
  node_index: number;
  leaf: string;
}

// A diamond resolved from on-chain DAS data, shaped for the existing diamonds UI.
export interface DiamondNft {
  assetId: string;
  tier: DiamondTier;
  serial: number;
  owner: string;
  name: string;
  animationUrl?: string;
}
