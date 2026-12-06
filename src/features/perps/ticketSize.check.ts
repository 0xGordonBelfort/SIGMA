// Self-check for the order ticket's size (ticketSizeUsd): a margin times the
// leverage, a chip's size as given. Pure.
//   npx tsx src/features/perps/ticketSize.check.ts
import { amountOf, ticketSizeUsd } from "./ticketSize";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};

const margin = (m: string) => ({ margin: m, size: "" });
const size = (s: string) => ({ margin: "", size: s });

eq("a margin is sized by the leverage", ticketSizeUsd(margin("12.15"), 10), 121.5);
eq("the same margin at another leverage is another size", ticketSizeUsd(margin("12.15"), 40), 486);
eq("to the cent, without float noise", ticketSizeUsd(margin("0.1"), 3), 0.3);
eq("a margin of a cent at 1× is a cent", ticketSizeUsd(margin("0.01"), 1), 0.01);
eq("a margin with no known leverage has no size", ticketSizeUsd(margin("12.15"), null), null);
eq("a leverage of zero sizes nothing", ticketSizeUsd(margin("12.15"), 0), null);
eq("a leverage that is not a number sizes nothing", ticketSizeUsd(margin("12.15"), Number.NaN), null);
eq("a margin too small to be a cent of size is no size", ticketSizeUsd(margin("0.001"), 1), null);
eq("a chip's size stands as given", ticketSizeUsd(size("50"), 10), 50);
eq("a chip's size needs no leverage", ticketSizeUsd(size("50"), null), 50);
eq("a chip's size is the same at any leverage", ticketSizeUsd(size("250"), 40), ticketSizeUsd(size("250"), 2));
eq("an empty ticket has no size", ticketSizeUsd({ margin: "", size: "" }, 10), null);
eq("with both set, the margin on screen is the one sized", ticketSizeUsd({ margin: "5", size: "999" }, 10), 50);
eq("a margin that is not a number has no size", ticketSizeUsd(margin("abc"), 10), null);
eq("a margin of zero has no size", ticketSizeUsd(margin("0"), 10), null);
eq("a typed amount: digits", amountOf("12.5"), 12.5);
eq("a typed amount: blank", amountOf("  "), null);
eq("a typed amount: a lone point", amountOf("."), null);
eq("a typed amount: negative", amountOf("-3"), null);

console.log(failed ? `\n${failed} FAILED` : "\nall pass");
process.exitCode = failed ? 1 : 0;
