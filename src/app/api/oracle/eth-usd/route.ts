// GET /api/oracle/eth-usd — ETH/USD for client surfaces. ETH is the quote asset
// on Robinhood Chain (id 4663), so this is the rate every Robinhood market's
// USD figure is stated at. There was no such route until this commit, which is
// why the Robinhood surfaces were reading the SOL rate.
//
// Same null-on-failure contract as the SOL route — see lib/launchpad/oracleRoute.ts.
import { nativeUsdResponse } from "@/lib/launchpad/oracleRoute";

export const dynamic = "force-dynamic";

export async function GET() {
  return nativeUsdResponse("robinhood");
}
