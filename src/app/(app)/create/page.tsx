// /create — the merged creation console (founder 2026-10-13).
//
// One center-page surface for Coins, NFTs and Hybrids (404), replacing two
// separate entries that lived in different places and looked nothing alike:
// "Create Coin" took over /launchpad full-width, "Create Collection" opened a
// phone-width three-step modal on /diamonds.
//
// Thin shell on purpose. Everything the console needs is either typed by the
// creator or read client-side (GET /api/mint/chains for per-chain deploy
// readiness), so there is nothing to fetch here and no reason to make this
// dynamic beyond the auth the (app) layout already applies.
//
// A phone has a page of its own (founder 2026-12-25: what you launch, then the
// chain, then the contracts); both stand on the one form (useCreateConsole).
import { CreateConsole } from "@/components/create/CreateConsole";
import { PhoneCreate } from "@/components/create/phone/PhoneCreate";
import { TwoLayouts } from "@/components/rewards/phone/TwoLayouts";
import { likelyPhone } from "@/lib/likelyPhone";

export const metadata = {
  title: "Create · Sigma",
};

export default async function CreatePage() {
  return <TwoLayouts desktop={<CreateConsole />} phone={<PhoneCreate />} likelyPhone={await likelyPhone()} />;
}
