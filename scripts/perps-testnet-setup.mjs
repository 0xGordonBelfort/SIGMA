#!/usr/bin/env node
// Sigma Perps — Hyperliquid TESTNET setup. Keys and approvals, kept OUT of the app.
//
//   node scripts/perps-testnet-setup.mjs keys           create the three testnet keys if missing
//   node scripts/perps-testnet-setup.mjs status         balances + approvals (public data only)
//   node scripts/perps-testnet-setup.mjs approve        test wallet signs approveBuilderFee + approveAgent
//   node scripts/perps-testnet-setup.mjs revoke-agent   retire the agent (kill switch, wallet side)
//
// Three keys, three jobs:
//   HL_TESTNET_BUILDER_PRIVATE_KEY  the Sigma builder. Used ONLY as a builder. Nothing in the app reads it.
//   HL_TESTNET_USER_PRIVATE_KEY     the test wallet's main key. Read ONLY by this script, to sign the
//                                   two approvals. The app never loads it.
//   HL_TESTNET_AGENT_PRIVATE_KEY    the API/agent wallet. The app trades with this. It can place and
//                                   cancel orders and cannot withdraw.
//
// RULES THIS FILE KEEPS: testnet only (the transport is hard-wired to testnet and no flag changes
// it); private keys are written to .env.local and NEVER printed, logged or echoed — only public
// addresses reach the terminal.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";

const ENV_PATH = resolve(process.cwd(), ".env.local");
const AGENT_NAME = "sigma-testnet";
const ARBITRUM_SEPOLIA = "0x66eee"; // signature chain for user-signed actions on testnet
const KEYS = {
  builder: "HL_TESTNET_BUILDER_PRIVATE_KEY",
  user: "HL_TESTNET_USER_PRIVATE_KEY",
  agent: "HL_TESTNET_AGENT_PRIVATE_KEY",
};
const PUBLIC = {
  builder: "NEXT_PUBLIC_SIGMA_PERPS_BUILDER_ADDRESS",
  user: "HL_TESTNET_USER_ADDRESS",
};

function readEnv() {
  return existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8") : "";
}

function getVar(text, name) {
  const m = text.match(new RegExp(`^${name}=(.*)$`, "m"));
  const v = m?.[1]?.trim().replace(/^["']|["']$/g, "");
  return v || null;
}

/** Sets one variable, replacing its own line if it exists. Touches no other line. */
function setVar(name, value) {
  let text = readEnv();
  const line = `${name}=${value}`;
  const re = new RegExp(`^${name}=.*$`, "m");
  if (re.test(text)) text = text.replace(re, line);
  else text = `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`;
  writeFileSync(existsSync(ENV_PATH) ? realpathSync(ENV_PATH) : ENV_PATH, text, { mode: 0o600 });
}

function account(role) {
  const key = getVar(readEnv(), KEYS[role]);
  if (!key) {
    throw new Error(`${KEYS[role]} is not set. Run: node scripts/perps-testnet-setup.mjs keys`);
  }
  return privateKeyToAccount(key);
}

const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

/** The ceiling the test wallet approves, as a percent string. Tenths of a bp → percent,
 *  held under Hyperliquid's 0.1% perps cap. */
function maxFeeRate() {
  const tenths = Number(process.env.NEXT_PUBLIC_SIGMA_PERPS_BUILDER_MAX_TENTHS_BP ?? 50);
  return `${(Math.min(tenths, 100) / 1000).toFixed(3)}%`;
}

async function keys() {
  let made = 0;
  for (const role of Object.keys(KEYS)) {
    if (getVar(readEnv(), KEYS[role])) continue;
    setVar(KEYS[role], generatePrivateKey());
    made += 1;
  }
  const builder = account("builder").address.toLowerCase();
  const user = account("user").address.toLowerCase();
  setVar(PUBLIC.builder, builder);
  setVar(PUBLIC.user, user);
  console.log(`${made} new key(s) written to .env.local (never printed).`);
  console.log(`Builder address (public):     ${builder}`);
  console.log(`Test wallet address (public): ${user}`);
  console.log(`Agent address (public):       ${account("agent").address.toLowerCase()}`);
  console.log("\nNext: fund the test wallet and the builder with testnet USDC, then run `approve`.");
}

async function status() {
  const builder = account("builder").address.toLowerCase();
  const user = account("user").address.toLowerCase();
  const agent = account("agent").address.toLowerCase();
  const value = async (address) => {
    try {
      return (await info.clearinghouseState({ user: address })).marginSummary.accountValue;
    } catch {
      return "unknown";
    }
  };
  console.log("Network: Hyperliquid testnet");
  console.log(`Builder      ${builder}  perps account value $${await value(builder)} (needs 100+)`);
  console.log(`Test wallet  ${user}  perps account value $${await value(user)}`);
  console.log(`Agent        ${agent}`);
  try {
    const max = await info.maxBuilderFee({ user, builder });
    console.log(`Builder fee ceiling approved by the test wallet: ${max} tenths of a bp`);
  } catch (e) {
    console.log(`Builder fee ceiling: could not read (${e.message})`);
  }
  try {
    const agents = await info.extraAgents({ user });
    const mine = agents.find((x) => x.address.toLowerCase() === agent);
    console.log(`Agent approved: ${mine ? `yes ("${mine.name}")` : "no"}`);
  } catch (e) {
    console.log(`Agent approval: could not read (${e.message})`);
  }
}

async function approve() {
  const wallet = account("user");
  const exchange = new ExchangeClient({ transport, wallet, signatureChainId: ARBITRUM_SEPOLIA });
  const builder = account("builder").address.toLowerCase();
  const agentAddress = account("agent").address.toLowerCase();
  console.log(`Approving a builder fee of up to ${maxFeeRate()} for ${builder} …`);
  await exchange.approveBuilderFee({ builder, maxFeeRate: maxFeeRate() });
  console.log(`Approving agent ${agentAddress} as "${AGENT_NAME}" …`);
  await exchange.approveAgent({ agentAddress, agentName: AGENT_NAME });
  console.log("Done. The app can now trade on testnet through the agent.");
}

async function revokeAgent() {
  // Hyperliquid has no "delete agent": approving a NEW address under the same name retires the
  // old one. We approve a throwaway address whose key is discarded on the spot, so no usable
  // agent remains, then blank the stored key. A retired key is never reused.
  const wallet = account("user");
  const exchange = new ExchangeClient({ transport, wallet, signatureChainId: ARBITRUM_SEPOLIA });
  const throwaway = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  await exchange.approveAgent({ agentAddress: throwaway, agentName: AGENT_NAME });
  setVar(KEYS.agent, "");
  console.log("Agent retired. To trade again: run `keys` (makes a fresh agent key), then `approve`.");
}

const commands = { keys, status, approve, "revoke-agent": revokeAgent };
const run = commands[process.argv[2]];
if (!run) {
  console.log("usage: node scripts/perps-testnet-setup.mjs keys | status | approve | revoke-agent");
  process.exit(1);
}
run().catch((e) => {
  // The message only — never the error object, which can carry request bodies.
  console.error(`Failed: ${e?.message ?? "unknown error"}`);
  process.exit(1);
});
