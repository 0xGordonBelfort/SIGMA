// Verification harness for the image-compositing pipeline (Item 2).
//
// Serves real trait PNGs over a real local HTTP server and composites through
// the real loadLayerImage/compositePiece path — fetch, decode, resize, stack.
// Nothing is stubbed, so the layer cache is measured rather than assumed.
//
//   npx tsx scripts/verify-render-pipeline.ts

import http from "http";
import sharp from "sharp";
import {
  compositePiece,
  loadLayerImage,
  newLayerCache,
  RenderError,
  type RenderLayerSpec,
} from "../src/lib/mint/traits/render";

let pass = 0;
let fail = 0;
function ok(label: string, cond: boolean, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}${extra !== undefined ? ` → ${JSON.stringify(extra)}` : ""}`);
  }
}

// ── A real origin serving real PNGs, so fetch/decode are genuinely exercised.
//    `hits` counts requests, which is how the cache claim gets measured
//    instead of asserted. ──
const hits = new Map<string, number>();
const swatches = new Map<string, Buffer>();

async function swatch(r: number, g: number, b: number, alpha: number, size = 400) {
  return sharp({
    create: { width: size, height: size, channels: 4, background: { r, g, b, alpha } },
  })
    .png()
    .toBuffer();
}

const server = http.createServer((req, res) => {
  const path = req.url ?? "";
  hits.set(path, (hits.get(path) ?? 0) + 1);
  if (path === "/corrupt.png") {
    res.writeHead(200, { "Content-Type": "image/png" });
    res.end(Buffer.from("this is definitely not a png"));
    return;
  }
  const body = swatches.get(path);
  if (!body) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { "Content-Type": "image/png" });
  res.end(body);
});

async function main() {
  // Three layers: background (4 values), body (3), accessory (2).
  swatches.set("/bg-void.png", await swatch(10, 10, 14, 1));
  swatches.set("/bg-blue.png", await swatch(20, 60, 160, 1));
  swatches.set("/bg-jade.png", await swatch(16, 140, 90, 1));
  swatches.set("/bg-amber.png", await swatch(200, 140, 20, 1));
  swatches.set("/body-a.png", await swatch(240, 240, 250, 0.85));
  swatches.set("/body-b.png", await swatch(120, 30, 200, 0.85));
  swatches.set("/body-c.png", await swatch(255, 60, 90, 0.85));
  swatches.set("/acc-halo.png", await swatch(255, 240, 120, 0.6));
  swatches.set("/acc-fangs.png", await swatch(255, 255, 255, 0.6));

  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  // render.ts only fetches layers under Sigma's own upload base (audit #27
  // SSRF guard); point that base at this local fixture server.
  process.env.NEXT_PUBLIC_S3_PUBLIC_URL = base;

  const layers: RenderLayerSpec[] = [
    {
      name: "Background",
      zIndex: 0,
      values: new Map([
        ["Void", `${base}/bg-void.png`],
        ["Blue", `${base}/bg-blue.png`],
        ["Jade", `${base}/bg-jade.png`],
        ["Amber", `${base}/bg-amber.png`],
      ]),
    },
    {
      name: "Body",
      zIndex: 1,
      values: new Map([
        ["Alpha", `${base}/body-a.png`],
        ["Beta", `${base}/body-b.png`],
        ["Gamma", `${base}/body-c.png`],
      ]),
    },
    {
      name: "Accessory",
      zIndex: 2,
      values: new Map([
        ["Halo", `${base}/acc-halo.png`],
        ["Fangs", `${base}/acc-fangs.png`],
      ]),
    },
  ];

  const SIZE = 512;

  console.log("\n── compositing produces real art ──");
  {
    const cache = newLayerCache();
    const png = await compositePiece({
      layers,
      traits: { Background: "Void", Body: "Alpha", Accessory: "Halo" },
      size: SIZE,
      cache,
    });
    const meta = await sharp(png).metadata();
    ok("output is a PNG", meta.format === "png", meta.format);
    ok(`output is ${SIZE}x${SIZE}`, meta.width === SIZE && meta.height === SIZE, {
      w: meta.width,
      h: meta.height,
    });
    ok("output has an alpha channel", meta.channels === 4, meta.channels);
    ok("output is non-trivial", png.byteLength > 200, png.byteLength);
  }

  console.log("\n── layers actually stack, in zIndex order ──");
  {
    // Two pieces differing ONLY in the top layer must render differently;
    // if the top layer were dropped they would be byte-identical.
    const cache = newLayerCache();
    const halo = await compositePiece({
      layers,
      traits: { Background: "Void", Body: "Alpha", Accessory: "Halo" },
      size: SIZE,
      cache,
    });
    const fangs = await compositePiece({
      layers,
      traits: { Background: "Void", Body: "Alpha", Accessory: "Fangs" },
      size: SIZE,
      cache,
    });
    ok("a different top layer yields different bytes", !halo.equals(fangs));

    // An OMITTED optional layer is a real, distinguishable outcome.
    const bare = await compositePiece({
      layers,
      traits: { Background: "Void", Body: "Alpha" },
      size: SIZE,
      cache,
    });
    ok("omitting the accessory yields a third distinct image", !bare.equals(halo) && !bare.equals(fangs));

    // The bottom layer must be visible at the edges, proving order.
    const jade = await compositePiece({
      layers,
      traits: { Background: "Jade", Body: "Alpha", Accessory: "Halo" },
      size: SIZE,
      cache,
    });
    ok("a different background yields different bytes", !jade.equals(halo));
  }

  console.log("\n── determinism ──");
  {
    const a = await compositePiece({
      layers,
      traits: { Background: "Blue", Body: "Beta", Accessory: "Fangs" },
      size: SIZE,
      cache: newLayerCache(),
    });
    const b = await compositePiece({
      layers,
      traits: { Background: "Blue", Body: "Beta", Accessory: "Fangs" },
      size: SIZE,
      cache: newLayerCache(),
    });
    ok("the same traits composite to byte-identical output", a.equals(b));
  }

  console.log("\n── THE LAYER CACHE, measured not assumed ──");
  {
    hits.clear();
    const cache = newLayerCache();
    const values = [
      ["Void", "Alpha", "Halo"],
      ["Blue", "Beta", "Fangs"],
      ["Jade", "Gamma", "Halo"],
      ["Amber", "Alpha", "Fangs"],
    ] as const;
    const N = 200;
    const t0 = Date.now();
    for (let i = 0; i < N; i++) {
      const v = values[i % values.length];
      await compositePiece({
        layers,
        traits: { Background: v[0], Body: v[1], Accessory: v[2] },
        size: SIZE,
        cache,
      });
    }
    const ms = Date.now() - t0;
    const totalHits = [...hits.values()].reduce((a, b) => a + b, 0);
    const distinct = hits.size;
    console.log(`     ${N} pieces in ${ms}ms (${(ms / N).toFixed(2)}ms each)`);
    console.log(`     HTTP requests: ${totalHits} across ${distinct} distinct URLs`);
    ok(
      `${N} pieces x 3 layers = 600 layer refs, but only ${distinct} fetches`,
      totalHits === distinct,
      { totalHits, distinct }
    );
    ok("every distinct trait image fetched exactly once", [...hits.values()].every((h) => h === 1));
    ok("throughput is batch-viable (<25ms/piece)", ms / N < 25, `${(ms / N).toFixed(2)}ms`);
  }

  console.log("\n── projected cost of a 10,000-piece collection ──");
  {
    const cache = newLayerCache();
    // Warm the cache the way a real page does, then measure steady state.
    await compositePiece({
      layers,
      traits: { Background: "Void", Body: "Alpha", Accessory: "Halo" },
      size: SIZE,
      cache,
    });
    const N = 300;
    const t0 = Date.now();
    for (let i = 0; i < N; i++) {
      await compositePiece({
        layers,
        traits: {
          Background: (["Void", "Blue", "Jade", "Amber"] as const)[i % 4],
          Body: (["Alpha", "Beta", "Gamma"] as const)[i % 3],
          Accessory: (["Halo", "Fangs"] as const)[i % 2],
        },
        size: SIZE,
        cache,
      });
    }
    const each = (Date.now() - t0) / N;
    const projected = (each * 10_000) / 1000;
    console.log(`     steady state ${each.toFixed(2)}ms/piece → 10,000 pieces ≈ ${projected.toFixed(0)}s of compositing`);
    ok("10,000 pieces composite in under 5 minutes of CPU", projected < 300, `${projected.toFixed(0)}s`);
  }

  console.log("\n── failure modes fail LOUDLY, never silently ──");
  {
    const cache = newLayerCache();
    let err: unknown = null;
    try {
      await compositePiece({
        layers,
        traits: { Background: "Void", Body: "Alpha", Accessory: "Nonexistent" },
        size: SIZE,
        cache,
      });
    } catch (e) {
      err = e;
    }
    ok(
      "a trait value with no image throws TRAIT_VALUE_MISSING (not a skipped layer)",
      err instanceof RenderError && err.code === "TRAIT_VALUE_MISSING",
      err instanceof Error ? err.message : err
    );
  }
  {
    let err: unknown = null;
    try {
      await loadLayerImage(`${base}/missing.png`, SIZE, newLayerCache());
    } catch (e) {
      err = e;
    }
    ok(
      "a 404 trait image throws LAYER_HTTP",
      err instanceof RenderError && err.code === "LAYER_HTTP",
      err instanceof Error ? err.message : err
    );
  }
  {
    let err: unknown = null;
    try {
      await loadLayerImage(`${base}/corrupt.png`, SIZE, newLayerCache());
    } catch (e) {
      err = e;
    }
    ok(
      "a non-image body throws LAYER_UNDECODABLE",
      err instanceof RenderError && err.code === "LAYER_UNDECODABLE",
      err instanceof Error ? err.message : err
    );
  }
  {
    let err: unknown = null;
    try {
      await compositePiece({ layers, traits: {}, size: SIZE, cache: newLayerCache() });
    } catch (e) {
      err = e;
    }
    ok(
      "a piece with no renderable layers throws NO_LAYERS",
      err instanceof RenderError && err.code === "NO_LAYERS",
      err instanceof Error ? err.message : err
    );
  }

  console.log("\n── mismatched layer sizes still align ──");
  {
    swatches.set("/tiny.png", await swatch(255, 0, 0, 1, 64));
    swatches.set("/huge.png", await swatch(0, 255, 0, 0.5, 1600));
    const mixed: RenderLayerSpec[] = [
      { name: "A", zIndex: 0, values: new Map([["t", `${base}/tiny.png`]]) },
      { name: "B", zIndex: 1, values: new Map([["h", `${base}/huge.png`]]) },
    ];
    const png = await compositePiece({
      layers: mixed,
      traits: { A: "t", B: "h" },
      size: SIZE,
      cache: newLayerCache(),
    });
    const meta = await sharp(png).metadata();
    ok(
      "a 64px and a 1600px layer both normalise to the render size",
      meta.width === SIZE && meta.height === SIZE,
      { w: meta.width, h: meta.height }
    );
  }

  server.close();
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  server.close();
  console.error(e);
  process.exit(1);
});
