// npx tsx src/lib/stocks/companyLogos.check.ts
//
// A company's logo, as /api/stocks/logo/<ticker> serves it. Every host is
// played by this file: nothing is asked of the network.

import { createRequire } from "node:module";
import sharp from "sharp";

const load = createRequire(__filename);
const marker = load.resolve("server-only");
load.cache[marker] = { id: marker, filename: marker, loaded: true, exports: {} } as unknown as NodeJS.Module;

let failed = 0;
const check = (what: string, ok: boolean, saw: unknown = "") => {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(saw)}`}`);
};

const asked: string[] = [];
let answer: () => Response = () => new Response(null, { status: 500 });
globalThis.fetch = (async (url: string | URL | Request) => {
  asked.push(String(url));
  return answer();
}) as typeof fetch;

void (async () => {
  const { GET } = await import("../../app/api/stocks/logo/[ticker]/route");
  const { COMPANY_LOGOS } = await import("./companyLogos");
  const get = (ticker: string) => GET(new Request("http://localhost/"), { params: Promise.resolve({ ticker }) });
  const wide = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#76b900" } }).webp().toBuffer();
  const picture = () => new Response(new Uint8Array(wide), { headers: { "content-type": "image/webp" } });

  for (const ticker of ["DOGE", "constructor", "nvda", ""]) check(`no logo for "${ticker}"`, (await get(ticker)).status === 404);
  check("...and no host is asked", asked.length === 0, asked);

  const lost = await get("NVDA");
  check("a host that is down is no picture, and not kept", lost.status === 502 && lost.headers.get("cache-control") === "no-store", lost.status);

  answer = picture;
  const [one, two] = await Promise.all([get("NVDA"), get("NVDA")]);
  const drawn = await sharp(Buffer.from(await one.arrayBuffer())).metadata();
  check("it is asked again, and drawn as a square", one.status === 200 && drawn.format === "png" && drawn.width === 256 && drawn.height === 256, drawn);
  check("...kept a day", /s-maxage=86400/.test(one.headers.get("cache-control") ?? ""));
  await get("NVDA");
  check("...and asked of its host once, however many want it", two.status === 200 && asked.length === 2 && asked.every((u) => u === COMPANY_LOGOS.NVDA), asked);

  answer = () => new Response(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg' width='40' height='40'><rect width='40' height='40' fill='#f00'/></svg>"), { headers: { "content-type": "image/svg+xml" } });
  const vector = await sharp(Buffer.from(await (await get("AAPL")).arrayBuffer())).metadata();
  check("a drawing is drawn as large", vector.width === 256 && vector.height === 256, vector);

  answer = () => new Response("<html>", { headers: { "content-type": "text/html" } });
  const page = await get("TSLA");
  check("a page is no picture", page.status === 404 && page.headers.get("cache-control") === "public, max-age=3600, s-maxage=3600", page.status);

  console.log(failed ? `\n${failed} failed` : "\nall good");
  process.exit(failed ? 1 : 0);
})();
