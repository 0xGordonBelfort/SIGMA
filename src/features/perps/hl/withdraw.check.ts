// Self-check for the tester WITHDRAW signing path (hl/withdraw.ts) and its
// poster's refusals (hl/testnetClients.ts postTestnetWithdraw). Run:
//   NODE_OPTIONS=--conditions=react-server npx tsx src/features/perps/hl/withdraw.check.ts
// Pure: it builds and signs with a key generated here and thrown away, reads
// nothing and never sends — postTestnetWithdraw is only called with payloads
// that must be refused BEFORE any request. Prints one line per case and exits
// non-zero on any failure.
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { PERPS_SIGNATURE_CHAIN_ID } from "../config";
import { assertTestnetApprovalTypedData, checkedSignature } from "./approvals";
import { postTestnetWithdraw } from "./testnetClients";
import {
  WITHDRAW_FIELDS,
  WITHDRAW_PRIMARY,
  assertSignedByDestination,
  assertTestnetWithdrawTypedData,
  buildTestnetWithdraw,
  canonicalUsd,
  type SignedTestnetWithdraw,
  type TestnetWithdrawTypedData,
  type WithdrawAction,
} from "./withdraw";

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, got: string) {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${got}`);
}
function refuses(name: string, fn: () => unknown, match: RegExp) {
  try {
    fn();
    check(name, false, "did not throw");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    check(name, match.test(msg), msg);
  }
}
async function refusesAsync(name: string, fn: () => Promise<unknown>, match: RegExp) {
  try {
    await fn();
    check(name, false, "did not throw");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    check(name, match.test(msg), msg);
  }
}
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

const key = generatePrivateKey();
const wallet = privateKeyToAccount(key);
const master = wallet.address.toLowerCase();
const other = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
const W = "13.95252";
const NOW = Date.now();

async function main() {
  // ── the happy path ────────────────────────────────────────────────────────
  const { action, typedData } = buildTestnetWithdraw({ amount: "2" }, master.toUpperCase().replace("0X", "0x"), W, NOW);
  check("destination is the signer, lowercased", action.destination === master, action.destination);
  check("action type withdraw3", action.type === "withdraw3", action.type);
  check("Testnet", action.hyperliquidChain === "Testnet" && typedData.message.hyperliquidChain === "Testnet", action.hyperliquidChain);
  check("signatureChainId is the one constant", action.signatureChainId === PERPS_SIGNATURE_CHAIN_ID, action.signatureChainId);
  check("domain chainId matches", typedData.domain.chainId === Number.parseInt(PERPS_SIGNATURE_CHAIN_ID, 16), String(typedData.domain.chainId));
  check("primaryType is Withdraw", typedData.primaryType === WITHDRAW_PRIMARY, typedData.primaryType);
  check(
    "types are the SDK's Withdraw3Types exactly",
    JSON.stringify(typedData.types[WITHDRAW_PRIMARY]) ===
      JSON.stringify([
        { name: "hyperliquidChain", type: "string" },
        { name: "destination", type: "string" },
        { name: "amount", type: "string" },
        { name: "time", type: "uint64" },
      ]),
    JSON.stringify(typedData.types[WITHDRAW_PRIMARY])
  );
  check("nonce field is time", action.time === NOW && typedData.message.time === NOW, String(action.time));
  check("amount canonical", action.amount === "2", action.amount);

  // The same field list as the installed SDK, read from the package.
  const sdk = (await import("@nktkas/hyperliquid/api/exchange")) as unknown as {
    Withdraw3Types: Record<string, { name: string; type: string }[]>;
  };
  check("matches @nktkas Withdraw3Types", JSON.stringify(sdk.Withdraw3Types[WITHDRAW_PRIMARY]) === JSON.stringify(WITHDRAW_FIELDS), "");

  const sig = await wallet.signTypedData({
    domain: typedData.domain,
    types: typedData.types,
    primaryType: typedData.primaryType,
    message: typedData.message,
  });
  const signature = await checkedSignature(typedData, sig, master);
  const signed: SignedTestnetWithdraw = { action, signature, nonce: action.time };
  await assertSignedByDestination(signed);
  check("signed withdraw recovers to its destination", true, "ok");

  // ── canonical amounts ─────────────────────────────────────────────────────
  check("canonicalUsd normalises 002.50", canonicalUsd("002.50") === "2.5", String(canonicalUsd("002.50")));
  check("canonicalUsd refuses 1e3", canonicalUsd("1e3") === null, String(canonicalUsd("1e3")));
  check("canonicalUsd refuses 7 dp", canonicalUsd("2.0000001") === null, String(canonicalUsd("2.0000001")));
  check("canonicalUsd refuses -2", canonicalUsd("-2") === null, String(canonicalUsd("-2")));

  // ── refusals: the request ─────────────────────────────────────────────────
  refuses(
    "caller-supplied destination refused",
    () => buildTestnetWithdraw({ amount: "2", destination: other } as unknown as { amount: string }, master, W, NOW),
    /amount and nothing else/
  );
  refuses("amount exactly $1 refused", () => buildTestnetWithdraw({ amount: "1" }, master, W, NOW), /above the \$1 fee/);
  refuses("amount under $1 refused", () => buildTestnetWithdraw({ amount: "0.5" }, master, W, NOW), /above the \$1 fee/);
  refuses("exponent amount refused", () => buildTestnetWithdraw({ amount: "2e0" }, master, W, NOW), /plain dollar figure/);
  refuses("more than 6 dp refused", () => buildTestnetWithdraw({ amount: "2.1234567" }, master, W, NOW), /plain dollar figure/);
  refuses("more than withdrawable refused", () => buildTestnetWithdraw({ amount: "13.952521" }, master, W, NOW), /more than can be withdrawn/);
  check("exactly withdrawable accepted", buildTestnetWithdraw({ amount: "13.95252" }, master, W, NOW).action.amount === "13.95252", "");
  refuses("unread withdrawable refused", () => buildTestnetWithdraw({ amount: "2" }, master, "NaN", NOW), /withdrawable balance was not read/);

  // ── refusals: the typed data ──────────────────────────────────────────────
  const opts = { signer: master, withdrawable: W, now: NOW };
  const mut = (f: (t: TestnetWithdrawTypedData & Record<string, unknown>) => void) => {
    const t = clone(typedData) as TestnetWithdrawTypedData & Record<string, unknown>;
    f(t);
    return t;
  };
  refuses("Mainnet refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.message.hyperliquidChain = "Mainnet")), opts), /must be Testnet/);
  refuses("foreign destination refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.message.destination = other)), opts), /only go to the wallet that signs/);
  refuses(
    "checksummed (non-canonical) destination refused",
    () => assertTestnetWithdrawTypedData(mut((t) => (t.message.destination = wallet.address)), opts),
    /only go to the wallet that signs/
  );
  refuses("wrong chainId refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.domain.chainId = 42161)), opts), /chainId must be/);
  refuses(
    "primaryType UsdSend refused",
    () =>
      assertTestnetWithdrawTypedData(
        mut((t) => {
          const f = t.types[WITHDRAW_PRIMARY];
          delete t.types[WITHDRAW_PRIMARY];
          t.types["HyperliquidTransaction:UsdSend"] = f;
          (t as Record<string, unknown>).primaryType = "HyperliquidTransaction:UsdSend";
        }),
        opts
      ),
    /only a withdraw/
  );
  refuses("extra message field refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.message.memo = "x")), opts), /unexpected message fields/);
  refuses(
    "extra type field refused",
    () => assertTestnetWithdrawTypedData(mut((t) => t.types[WITHDRAW_PRIMARY].push({ name: "memo", type: "string" })), opts),
    /unexpected action types/
  );
  refuses("extra top-level field refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.extra = 1)), opts), /unexpected typed-data fields/);
  refuses("non-zero verifyingContract refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.domain.verifyingContract = other as `0x${string}`)), opts), /verifyingContract must be zero/);
  refuses("stale time refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.message.time = NOW - 3 * 86_400_000)), opts), /not a current time/);
  refuses("amount over withdrawable in typed data refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.message.amount = "20")), opts), /more than can be withdrawn/);
  refuses("amount with exponent in typed data refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.message.amount = "2e0")), opts), /plain dollar figure/);
  refuses("amount with trailing zero refused", () => assertTestnetWithdrawTypedData(mut((t) => (t.message.amount = "2.50")), opts), /plain dollar figure/);
  refuses(
    "action differing from signed refused",
    () => assertTestnetWithdrawTypedData(typedData, { ...opts, action: { ...action, amount: "3" } }),
    /does not match what is signed/
  );
  refuses(
    "action with an extra field refused",
    () => assertTestnetWithdrawTypedData(typedData, { ...opts, action: { ...action, memo: "x" } as unknown as WithdrawAction }),
    /fields that are not signed/
  );
  // The approval bridge must not sign a withdraw either.
  refuses("approvals assert refuses a withdraw", () => assertTestnetApprovalTypedData(clone(typedData)), /only an agent or builder-fee/);

  // ── refusals: the poster (no request is made for any of these) ────────────
  await refusesAsync(
    "post: time ≠ nonce refused",
    () => postTestnetWithdraw({ ...signed, nonce: signed.nonce + 1 }),
    /nonce must equal the signed time/
  );
  await refusesAsync(
    "post: Mainnet refused",
    () => postTestnetWithdraw({ ...signed, action: { ...signed.action, hyperliquidChain: "Mainnet" as "Testnet" } }),
    /not for the test network/
  );
  await refusesAsync(
    "post: destination swapped after signing refused",
    () => postTestnetWithdraw({ ...signed, action: { ...signed.action, destination: other as `0x${string}` } }),
    /not from the destination wallet/
  );
  await refusesAsync(
    "post: wrong signature chain refused",
    () => postTestnetWithdraw({ ...signed, action: { ...signed.action, signatureChainId: "0x1" as typeof PERPS_SIGNATURE_CHAIN_ID } }),
    /chain does not match/
  );
  await refusesAsync(
    "post: extra action field refused",
    () => postTestnetWithdraw({ ...signed, action: { ...signed.action, memo: "x" } as unknown as WithdrawAction }),
    /fields that are not signed/
  );
  await refusesAsync(
    "post: signature by another key refused",
    async () => {
      const otherSig = await privateKeyToAccount(generatePrivateKey()).signTypedData({
        domain: typedData.domain,
        types: typedData.types,
        primaryType: typedData.primaryType,
        message: typedData.message,
      });
      const v = Number.parseInt(otherSig.slice(130, 132), 16);
      return postTestnetWithdraw({
        ...signed,
        signature: { r: `0x${otherSig.slice(2, 66)}`, s: `0x${otherSig.slice(66, 130)}`, v: v < 27 ? v + 27 : v },
      });
    },
    /not from the destination wallet/
  );
  await refusesAsync(
    "checkedSignature: a signature not from the master refused",
    () => checkedSignature(typedData, sig, other),
    /not from this wallet/
  );

  console.log(`\n${passed} PASS / ${failed} FAIL`);
  if (failed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
