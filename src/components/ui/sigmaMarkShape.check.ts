// npx tsx src/components/ui/sigmaMarkShape.check.ts
// The outline in sigmaMarkShape.ts is the logo file's own, block for block.

import { readFileSync } from "node:fs";
import { SIGMA_MARK_H, SIGMA_MARK_PATH, SIGMA_MARK_W } from "./sigmaMarkShape";

const file = readFileSync("public/sigma-mark.svg", "utf8");
let failed = 0;
const check = (what: string, ok: boolean) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed += 1;
};

check("the size is the file's", file.includes(`viewBox="0 0 ${SIGMA_MARK_W} ${SIGMA_MARK_H}"`));

const outline = [...file.matchAll(/<(rect|path) ([^>]*)\/>/g)].map(([, kind, attrs]) => {
  const at = (name: string) => attrs.match(new RegExp(`(?:^| )${name}="([^"]*)"`))?.[1] ?? "";
  if (kind === "path") return at("d");
  const [x, y, w, h, r] = ["x", "y", "width", "height", "rx"].map((n) => Number(at(n)));
  const arc = (ax: number, ay: number) => `A${r} ${r} 0 0 1 ${ax} ${ay}`;
  return `M${x + r} ${y}H${x + w - r}${arc(x + w, y + r)}V${y + h - r}${arc(x + w - r, y + h)}H${x + r}${arc(x, y + h - r)}V${y + r}${arc(x + r, y)}Z`;
});
check("it has four blocks", outline.length === 4);
check("each block is the file's", outline.join("") === SIGMA_MARK_PATH);

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
