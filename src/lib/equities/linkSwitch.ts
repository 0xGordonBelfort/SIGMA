// Whether the Robinhood equities link (the member's own account at Robinhood:
// ./robinhoodLink.ts) is on in this build. OFF since 2027-01-01, unless the
// deployment says NEXT_PUBLIC_SIGMA_EQUITIES_LINK=1. ONE answer for all of it:
//   · the consent sheet's third row, the cookie that carries its tick and the
//     record it leaves on the account;
//   · the settings card, the read behind it and the route its Connect asks;
//   · the "Robinhood" tile of the phone's Connect apps.
// Off, none of them shows, reads or writes anything, and the rest of each
// screen stands as it did before the link came. A record an account already
// holds is left as it is.
//
// NOT Robinhood Chain: what is named ROBINHOOD_ or `robinhood` elsewhere in
// this repo is the chain, and never asks here.
//
// A function, not a constant, with the setting's name written out in full: the
// build puts the value into the browser's code, and the gate
// (scripts/verify-equities-link.ts) asks for both answers in one run.
//
// Safe to import anywhere (client, server, a gate script): no imports.
export function equitiesLinkOn(): boolean {
  return process.env.NEXT_PUBLIC_SIGMA_EQUITIES_LINK === "1";
}
