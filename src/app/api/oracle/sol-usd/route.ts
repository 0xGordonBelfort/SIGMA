// GET /api/oracle/sol-usd — SOL/USD for client surfaces. See
// lib/launchpad/oracleRoute.ts for the null-on-failure contract this shares
// with /api/oracle/eth-usd.
import { nativeUsdResponse } from "@/lib/launchpad/oracleRoute";

export const dynamic = "force-dynamic";

export async function GET() {
  return nativeUsdResponse("solana");
}
