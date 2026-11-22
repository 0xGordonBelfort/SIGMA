// Sigma Perps — which named agent slot a new approval takes. Pure.
//
// The venue allows three named agents per account. Sigma uses fixed names
// ("sigma-1" … "sigma-3", config.ts PERPS_AGENT_SLOTS), so approving a new
// agent under a slot's name retires whatever held that slot — the venue's own
// way to replace an agent. The ADDRESS is new every time and never reused.
import { PERPS_AGENT_SLOTS } from "../config";
import type { AgentSlot } from "../hl/approvals";

export interface VenueAgent {
  address: string;
  name: string;
  validUntil: number;
}

/** The slot a venue agent name belongs to, or null for a non-Sigma agent.
 *  The venue may or may not keep the " valid_until …" suffix on the name. */
export function slotOf(name: string): AgentSlot | null {
  const m = /^(sigma-[1-3])(?:\s|$)/.exec(name);
  return m && (PERPS_AGENT_SLOTS as readonly string[]).includes(m[1]) ? (m[1] as AgentSlot) : null;
}

/** In order: the slot this browser last held, when nobody else has taken it
 *  since (it replaces its own old agent); a slot nobody holds; a slot whose
 *  agent has expired; the slot whose agent expires first. */
export function pickSlot(
  agents: readonly VenueAgent[],
  own: { slot: string; agentAddress: string } | null,
  now: number
): AgentSlot {
  if (own && (PERPS_AGENT_SLOTS as readonly string[]).includes(own.slot)) {
    const holder = agents.find((a) => slotOf(a.name) === own.slot);
    if (!holder || holder.address.toLowerCase() === own.agentAddress.toLowerCase()) return own.slot as AgentSlot;
  }
  const held = new Map<AgentSlot, number>();
  for (const a of agents) {
    const s = slotOf(a.name);
    if (s) held.set(s, Math.min(held.get(s) ?? Infinity, a.validUntil));
  }
  const free = PERPS_AGENT_SLOTS.find((s) => !held.has(s));
  if (free) return free;
  const expired = PERPS_AGENT_SLOTS.find((s) => (held.get(s) ?? 0) <= now);
  if (expired) return expired;
  return [...PERPS_AGENT_SLOTS].sort((a, b) => (held.get(a) ?? 0) - (held.get(b) ?? 0))[0];
}
