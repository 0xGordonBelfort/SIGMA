#!/usr/bin/env node
// Write src/lib/evm/nft/sigmaBasicNftArtifact.ts from a FRESH, ATTESTED compile
// of contracts/evm/SigmaBasicNFT.sol.
//
// Goes through scripts/evm/attest.mjs — the same door every harness and deploy
// script uses — so the module can only ever be written from bytecode this run
// compiled from the source on disk. build/evm is gitignored; the module is
// committed, which is why the parity gate (verify-evm-nft-artifact.mjs) exists.
//
// Usage: node scripts/evm/export-nft-artifact.mjs

import fs from "node:fs";
import path from "node:path";
import { ROOT, artifact, SOLC_VERSION } from "./attest.mjs";
import { NFT_CONTRACT, NFT_MODULE, NFT_SOURCE, renderNftModule, sha256 } from "./nft-artifact-render.mjs";

const art = artifact(NFT_CONTRACT);
const sourceHash = sha256(fs.readFileSync(path.join(ROOT, NFT_SOURCE), "utf8"));
const out = renderNftModule(art, { sourceHash, solcVersion: SOLC_VERSION });
fs.mkdirSync(path.dirname(path.join(ROOT, NFT_MODULE)), { recursive: true });
fs.writeFileSync(path.join(ROOT, NFT_MODULE), out);
console.log(
  `${NFT_MODULE} written — ${NFT_CONTRACT} creation ${(art.bytecode.length - 2) / 2} B, ` +
    `runtime ${(art.deployedBytecode.length - 2) / 2} B, source ${sourceHash.slice(0, 12)}…`
);
