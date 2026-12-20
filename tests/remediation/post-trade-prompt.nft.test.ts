// The post-trade prompt on NFTs: a Solana mint (PublicMintButton), an EVM mint
// (EvmPublicMintButton) and a marketplace purchase (DockNftSemiView). Each
// success path calls the shared prompt with the collection; no failure, and
// no sample, does. Static pins over the code as tsx runs it (comments gone),
// plus the builder run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as ts from "typescript";
import { nftTrade } from "../../src/lib/thesis/postTradeAssets";

const code = (p: string) =>
  ts.transpileModule(readFileSync(p, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve, removeComments: true },
  }).outputText;

/** From `from` to the first `to` after it. */
const between = (s: string, from: string | RegExp, to: string | RegExp) => {
  const a = typeof from === "string" ? s.indexOf(from) : s.search(from);
  assert.ok(a >= 0, `${from} not found`);
  const rest = s.slice(a);
  const b = typeof to === "string" ? rest.indexOf(to) : rest.search(to);
  return b < 0 ? rest : rest.slice(0, b);
};

test("the builder keys an NFT by its collection id, ticker by the server's rule", () => {
  const t = nftTrade({ collectionId: "col_1", name: "Vault Keys", symbol: "vkeys", chain: "solana", id: "sig" });
  assert.deepEqual(
    { kind: t.kind, id: t.id, side: t.side, cls: t.asset.assetClass, key: t.asset.key, ticker: t.asset.ticker },
    { kind: "nft", id: "sig", side: "LONG", cls: "NFT", key: "col_1", ticker: "VKEYS" }
  );
  assert.equal(nftTrade({ collectionId: "c", name: "Grain Pals", chain: null, id: "x" }).asset.ticker, "GRAIN PALS");
});

test("Solana mint: the prompt follows a mint that landed, never the catch", () => {
  const s = code("src/components/collections/PublicMintButton.tsx");
  const ok = between(s, "const r = await buyMint({ collectionId, name });", /\}\s*catch \(e\)/);
  assert.match(ok, /promptAfterTrade\(nftTrade\(\{ collectionId, name, chain: "solana", id: r\.txSig \}\)\);/);
  assert.equal((s.match(/promptAfterTrade\(/g) ?? []).length, 1);
});

test("EVM mint: the prompt follows a confirmed, recorded mint, never the catch", () => {
  const s = code("src/components/collections/EvmPublicMintButton.tsx");
  const ok = between(s, "const r = await evm.mint(", /\}\s*catch \(e\)/);
  assert.match(ok, /promptAfterTrade\(nftTrade\(\{ collectionId, name, chain: chain === "ROBINHOOD" \? "robinhood" : "ethereum", id: r\.txHash \}\)\);/);
  assert.equal((s.match(/promptAfterTrade\(/g) ?? []).length, 1);
  // The page hands it the collection's name.
  assert.match(code("src/app/(app)/collections/[slug]/page.tsx"), /<EvmPublicMintButton\s+collectionId=\{c\.id\}\s+name=\{c\.name\}/);
});

test("marketplace purchase: the prompt is inside the confirmed-purchase branch only, after a sample has returned", () => {
  const s = code("src/components/dock/DockNftSemiView.tsx");
  const success = between(s, "if (r.ok && result?.ok && result.txHash) {", "return;");
  assert.match(success, /promptAfterTrade\(nftTrade\(\{\s*collectionId: collection\.id,\s*name: collection\.name,\s*symbol: collection\.symbol,/);
  assert.match(success, /id: result\.txHash,?\s*\}\)\)/);
  assert.equal((s.match(/promptAfterTrade\(/g) ?? []).length, 1);
  // The sample check returns before the purchase is even attempted.
  const ladder = between(s, "const attemptBuy = useCallback(", "await executeBuy(");
  assert.match(ladder, /if \(colIsFixture \|\| itemIsFixture\) \{[\s\S]*?return;\s*\}/);
  assert.doesNotMatch(ladder, /promptAfterTrade/);
});
