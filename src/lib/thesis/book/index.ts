// The thesis order book, in TypeScript: the quote library's engine.
//
// A faithful port of programs/prediction-escrow/src/book.rs (R1–R12): the
// engine the Solana escrow runs, and from which the vectors file
// (test/vectors/thesis-book.json) is generated. scripts/thesis-book-replay.ts
// replays that file through this port. Pure: no IO, no React, no chain access.
//
//   types.ts       constants, kinds, records, BookError
//   math.ts        value, Rk, the rake split, a resting buy's lock, the seed's size
//   book.ts        the book: slots and per-level FIFO lists, as the Solana account
//   engine.ts      the market and positions; the seed, plan/apply (R3–R7), cancel
//                  (R8), the close crank (R9), R12's window, R3.6 read from the book
//   settle.ts      R10: resolve, void, payouts and the legs
//   invariants.ts  R11 on a whole market
//   sim.ts         a whole market with its keys' money, as the shared file records it
//   quote.ts       for the app: `quote` (a placement previewed on copies, with the
//                  keys it books), `partiesOf` and `headlinePrice`
//
// Not re-exported here, so the engine stays free of dependencies:
//   accounts.ts    Solana: the thesis PDAs, `quotePlaceOrder` and
//                  `remainingAccountsFor` (@solana/web3.js); import it directly
//
// Errors: every function returns or throws a BookError whose `code` names the
// Rust variant (see types.ts). Integers: u64/i64 figures are bigints.

export * from "./types";
export * from "./math";
export * from "./book";
export * from "./engine";
export * from "./settle";
export * from "./invariants";
export * from "./sim";
export * from "./quote";
