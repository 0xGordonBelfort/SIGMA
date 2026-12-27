// The Whitelist-Only Bonding Curve gate that every swap surface on the phone asks
// before a curve buy. Fails OPEN on an outage: the program is the final arbiter.

export async function curveWhitelist(mint: string, wallet: string): Promise<{ allowed: boolean; reason: string }> {
  const reason = "This coin's bonding curve is whitelist-only.";
  try {
    const res = await fetch(`/api/launchpad/whitelist/check?mint=${encodeURIComponent(mint)}&wallet=${encodeURIComponent(wallet)}`);
    if (!res.ok) return { allowed: true, reason };
    const body = (await res.json()) as { allowed?: boolean; reason?: string };
    return { allowed: body.allowed !== false, reason: body.reason || reason };
  } catch {
    return { allowed: true, reason };
  }
}
