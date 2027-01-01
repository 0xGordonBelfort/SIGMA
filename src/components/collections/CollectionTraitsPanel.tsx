"use client";

// Trait layers + Generate, shown to a collection's creator (audit F010).
//
// The generative pipeline is CREATE → upload layers → generate → render. The
// routes for steps 2 and 3 existed (PUT /traits, POST /generate) but nothing
// in the app called them, so every generative collection stopped at step 1
// and Render answered NOT_GENERATED. This panel is those two steps:
//
//   • layers are edited as ONE document and saved with one PUT — the route
//     replaces rather than patches, so there is no half-applied middle;
//   • Generate assigns traits + rarity (instant) and the page reloads so the
//     render panel and the item grid pick up the generated pool.
//
// Once pieces exist the route refuses to replace the layers (ALREADY_GENERATED),
// so the editor turns read-only and says why rather than offering a Save that
// can only fail.

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import {
  ArrowDown,
  ArrowUp,
  ImagePlus,
  Layers,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  responseErrorCopy,
  thrownErrorCopy,
  ViewerError,
} from "@/lib/mint/viewerError";

type Value = { name: string; imageUrl: string; weight: number };
export type Layer = { name: string; required: boolean; values: Value[] };

/** What the phone's own drawing of this panel is made from (collections/phone/LayerTools). */
export interface LayerToolsProps {
  /** Null until they are read, and where they could not be (`error` says so). */
  layers: Layer[] | null;
  supply: number;
  /** How many pieces they have been made into. After that they stand as they are. */
  generated: number;
  /** How many different ones they can make. */
  combos: number;
  dirty: boolean;
  /** Every layer has a name and a picture, and every picture a name. */
  namesOk: boolean;
  busy: null | "save" | "generate" | "upload";
  error: string | null;
  edit: (fn: (draft: Layer[]) => Layer[]) => void;
  addImages: (layer: number, files: FileList | null) => void;
  onSave: () => void;
  onGenerate: () => void;
  onAgain: () => void;
}

const UPLOAD_ENDPOINT = "/api/upload/trait-layer";
const MAX_BYTES = 8 * 1024 * 1024;

/** Unique pieces the layers can express — the same product the server's
 *  maxCombinations computes (an optional layer adds the "empty" outcome). */
function combinations(layers: Layer[]): number {
  return layers.reduce(
    (n, l) => n * (l.values.length + (l.required ? 0 : 1)),
    layers.length ? 1 : 0,
  );
}

const named = (layers: Layer[]) =>
  layers.every(
    (l) =>
      l.name.trim() &&
      l.values.length > 0 &&
      l.values.every((v) => v.name.trim()),
  );

function valueNameFromFile(file: File): string {
  const base = file.name
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return (base || "value").slice(0, 48);
}

export function CollectionTraitsPanel({
  collectionId,
  supply,
  view: View,
  onGenerated,
}: {
  collectionId: string;
  supply: number;
  /** Drawn by this in place of the card. */
  view?: ComponentType<LayerToolsProps>;
  /** The pieces are made: with this, the page is not loaded again for them. */
  onGenerated?: () => void;
}) {
  const [layers, setLayers] = useState<Layer[] | null>(null);
  const [generated, setGenerated] = useState<number>(0);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "generate" | "upload">(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileInputs = useRef<Record<number, HTMLInputElement | null>>({});

  const load = useCallback(async () => {
    try {
      const [t, g] = await Promise.all([
        fetch(`/api/collections/${collectionId}/traits`, { cache: "no-store" }),
        fetch(`/api/collections/${collectionId}/generate?take=1`, {
          cache: "no-store",
        }),
      ]);
      const tb = (await t.json().catch(() => null)) as {
        layers?: { name: string; required: boolean; values: Value[] }[];
        message?: string;
        error?: string;
      } | null;
      if (!t.ok || !tb?.layers)
        throw new ViewerError(
          responseErrorCopy(
            tb,
            "Trait layers are unavailable — try again shortly.",
          ),
        );
      setLayers(
        tb.layers.map((l) => ({
          name: l.name,
          required: l.required,
          values: l.values,
        })),
      );
      const gb = (await g.json().catch(() => null)) as {
        total?: number;
      } | null;
      setGenerated(g.ok && typeof gb?.total === "number" ? gb.total : 0);
      setDirty(false);
    } catch (e) {
      setError(
        thrownErrorCopy(e, "Trait layers are unavailable — try again shortly."),
      );
    }
  }, [collectionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const combos = useMemo(() => (layers ? combinations(layers) : 0), [layers]);
  const locked = generated > 0;

  function edit(fn: (draft: Layer[]) => Layer[]) {
    setLayers((prev) =>
      prev ? fn(prev.map((l) => ({ ...l, values: [...l.values] }))) : prev,
    );
    setDirty(true);
    setNote(null);
  }

  async function addImages(layerIdx: number, files: FileList | null) {
    if (!files || files.length === 0) return;
    setBusy("upload");
    setError(null);
    const added: Value[] = [];
    try {
      for (const file of Array.from(files)) {
        if (!file.type.startsWith("image/"))
          throw new ViewerError(`"${file.name}" isn't an image.`);
        if (file.size > MAX_BYTES)
          throw new ViewerError(`"${file.name}" is over 8MB.`);
        const form = new FormData();
        form.append("file", file);
        const res = await fetch(UPLOAD_ENDPOINT, {
          method: "POST",
          body: form,
        });
        const data = (await res.json().catch(() => null)) as {
          publicUrl?: string;
          message?: string;
          error?: string;
        } | null;
        if (!res.ok || !data?.publicUrl)
          throw new ViewerError(
            responseErrorCopy(data, `Uploading "${file.name}" failed.`),
          );
        added.push({
          name: valueNameFromFile(file),
          imageUrl: data.publicUrl,
          weight: 1,
        });
      }
    } catch (e) {
      setError(thrownErrorCopy(e, "Upload failed — try again."));
    } finally {
      // Whatever uploaded before a failure is kept — it is already stored.
      if (added.length)
        edit((d) =>
          d.map((l, i) =>
            i === layerIdx ? { ...l, values: [...l.values, ...added] } : l,
          ),
        );
      setBusy(null);
    }
  }

  async function save(): Promise<boolean> {
    if (!layers) return false;
    setBusy("save");
    setError(null);
    try {
      const res = await fetch(`/api/collections/${collectionId}/traits`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          // zIndex IS the list order: the first layer composites at the back.
          layers: layers.map((l, i) => ({
            name: l.name.trim(),
            zIndex: i,
            required: l.required,
            values: l.values.map((v) => ({
              name: v.name.trim(),
              imageUrl: v.imageUrl,
              weight: v.weight,
            })),
          })),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!res.ok)
        throw new ViewerError(
          responseErrorCopy(
            data,
            "Couldn't save the layers — check every layer and value has a name.",
          ),
        );
      setDirty(false);
      setNote("Layers saved.");
      return true;
    } catch (e) {
      setError(thrownErrorCopy(e, "Couldn't save the layers."));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function generate() {
    if (dirty && !(await save())) return;
    setBusy("generate");
    setError(null);
    try {
      const res = await fetch(`/api/collections/${collectionId}/generate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => null)) as {
        generated?: number;
        message?: string;
        error?: string;
      } | null;
      if (!res.ok)
        throw new ViewerError(
          responseErrorCopy(data, "Couldn't generate the collection."),
        );
      if (onGenerated) {
        await load();
        setBusy(null);
        onGenerated();
        return;
      }
      // A full reload, not router.refresh(): the render panel and the item
      // grid read the generated pool on mount, and a refresh keeps them as
      // they were.
      window.location.reload();
    } catch (e) {
      setError(thrownErrorCopy(e, "Couldn't generate the collection."));
      setBusy(null);
    }
  }

  if (View) {
    return (
      <View
        {...{ layers, supply, generated, combos, dirty, busy, error, edit }}
        namesOk={!!layers && named(layers)}
        addImages={(layer, files) => void addImages(layer, files)}
        onSave={() => void save()}
        onGenerate={() => void generate()}
        onAgain={() => {
          setError(null);
          void load();
        }}
      />
    );
  }

  if (!layers) {
    return error ? (
      <div className="rounded-2xl border border-ink-700 bg-ink-800 px-4 py-3.5 text-[12px] text-red-300">
        {error}
      </div>
    ) : null;
  }

  const namesOk = named(layers);
  const enough = combos >= supply;
  const canGenerate =
    !locked && layers.length > 0 && namesOk && enough && busy === null;

  return (
    <section
      className="rounded-2xl border border-ink-700 bg-ink-800 px-4 py-3.5"
      aria-label="Trait layers"
    >
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-ink-900 text-ink-300">
          <Layers size={14} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-ink-500">
            Trait layers
          </div>
          <div className="truncate text-[13px] font-bold text-white">
            {locked
              ? `${generated.toLocaleString()} pieces generated`
              : layers.length
                ? `${combos.toLocaleString()} unique pieces possible · supply ${supply.toLocaleString()}`
                : "Add the layers your pieces are built from"}
          </div>
        </div>
      </div>

      {locked ? (
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink-400">
          Traits and rarity are assigned. The layers are locked now — changing
          them underneath generated pieces would leave those pieces describing
          traits that no longer exist.
        </p>
      ) : (
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink-400">
          One layer per trait type, back to front. Heavier values appear more
          often; the percentage is worked out across the layer. An optional
          layer can also come out empty.
        </p>
      )}

      <div className="mt-3 space-y-3">
        {layers.map((l, li) => {
          const total = l.values.reduce((a, v) => a + v.weight, 0);
          return (
            <div
              key={li}
              className="rounded-xl border border-ink-700 bg-ink-900/60 p-3"
            >
              <div className="flex items-center gap-2">
                <input
                  value={l.name}
                  disabled={locked}
                  maxLength={48}
                  placeholder={`Layer ${li + 1} (e.g. Background)`}
                  onChange={(e) =>
                    edit((d) =>
                      d.map((x, i) =>
                        i === li ? { ...x, name: e.target.value } : x,
                      ),
                    )
                  }
                  className="h-8 min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-900 px-2.5 text-[12.5px] font-bold text-white outline-none focus:border-ink-500 disabled:opacity-70"
                />
                {!locked ? (
                  <>
                    <label className="flex shrink-0 items-center gap-1.5 text-[11px] text-ink-400">
                      <input
                        type="checkbox"
                        checked={!l.required}
                        onChange={(e) =>
                          edit((d) =>
                            d.map((x, i) =>
                              i === li
                                ? { ...x, required: !e.target.checked }
                                : x,
                            ),
                          )
                        }
                      />
                      Can be empty
                    </label>
                    <button
                      type="button"
                      aria-label="Move layer back"
                      disabled={li === 0}
                      onClick={() =>
                        edit((d) => {
                          [d[li - 1], d[li]] = [d[li], d[li - 1]];
                          return d;
                        })
                      }
                      className="grid h-7 w-7 place-items-center rounded-lg text-ink-400 hover:text-white disabled:opacity-30"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label="Move layer forward"
                      disabled={li === layers.length - 1}
                      onClick={() =>
                        edit((d) => {
                          [d[li], d[li + 1]] = [d[li + 1], d[li]];
                          return d;
                        })
                      }
                      className="grid h-7 w-7 place-items-center rounded-lg text-ink-400 hover:text-white disabled:opacity-30"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label="Remove layer"
                      onClick={() => edit((d) => d.filter((_, i) => i !== li))}
                      className="grid h-7 w-7 place-items-center rounded-lg text-ink-400 hover:text-red-300"
                    >
                      <Trash2 size={13} />
                    </button>
                  </>
                ) : null}
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {l.values.map((v, vi) => (
                  <div
                    key={vi}
                    className="flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-800 p-1.5"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={v.imageUrl}
                      alt=""
                      className="h-10 w-10 shrink-0 rounded-md bg-ink-900 object-contain"
                    />
                    <div className="min-w-0 flex-1">
                      <input
                        value={v.name}
                        disabled={locked}
                        maxLength={48}
                        onChange={(e) =>
                          edit((d) =>
                            d.map((x, i) =>
                              i === li
                                ? {
                                    ...x,
                                    values: x.values.map((y, j) =>
                                      j === vi
                                        ? { ...y, name: e.target.value }
                                        : y,
                                    ),
                                  }
                                : x,
                            ),
                          )
                        }
                        className="h-6 w-full rounded border border-transparent bg-transparent px-1 text-[11.5px] font-semibold text-white outline-none focus:border-ink-600 disabled:opacity-80"
                      />
                      <div className="flex items-center gap-1 px-1 text-[10.5px] text-ink-400">
                        <span>weight</span>
                        <input
                          type="number"
                          min={1}
                          max={1_000_000}
                          value={v.weight}
                          disabled={locked}
                          onChange={(e) => {
                            const w = Math.max(
                              1,
                              Math.min(
                                1_000_000,
                                Math.floor(Number(e.target.value) || 1),
                              ),
                            );
                            edit((d) =>
                              d.map((x, i) =>
                                i === li
                                  ? {
                                      ...x,
                                      values: x.values.map((y, j) =>
                                        j === vi ? { ...y, weight: w } : y,
                                      ),
                                    }
                                  : x,
                              ),
                            );
                          }}
                          className="h-5 w-14 rounded border border-ink-700 bg-ink-900 px-1 text-[10.5px] text-white outline-none disabled:opacity-70"
                        />
                        <span className="tabular-nums">
                          {total > 0
                            ? `${((v.weight / total) * 100).toFixed(1)}%`
                            : ""}
                        </span>
                      </div>
                    </div>
                    {!locked ? (
                      <button
                        type="button"
                        aria-label="Remove value"
                        onClick={() =>
                          edit((d) =>
                            d.map((x, i) =>
                              i === li
                                ? {
                                    ...x,
                                    values: x.values.filter((_, j) => j !== vi),
                                  }
                                : x,
                            ),
                          )
                        }
                        className="grid h-6 w-6 shrink-0 place-items-center rounded text-ink-500 hover:text-red-300"
                      >
                        <Trash2 size={12} />
                      </button>
                    ) : null}
                  </div>
                ))}
                {!locked ? (
                  <>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => fileInputs.current[li]?.click()}
                      className="flex min-h-[54px] items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-ink-700 text-[11.5px] font-bold text-ink-300 transition hover:border-ink-600 hover:text-white disabled:opacity-60"
                    >
                      {busy === "upload" ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <ImagePlus size={13} />
                      )}
                      Add images
                    </button>
                    <input
                      ref={(el) => {
                        fileInputs.current[li] = el;
                      }}
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        void addImages(li, e.target.files);
                        e.currentTarget.value = "";
                      }}
                    />
                  </>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {!locked ? (
        <>
          <button
            type="button"
            onClick={() =>
              edit((d) => [...d, { name: "", required: true, values: [] }])
            }
            disabled={layers.length >= 50}
            className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-xl border border-ink-700 px-3 text-[12px] font-bold text-ink-300 transition hover:border-ink-600 hover:text-white disabled:opacity-50"
          >
            <Plus size={13} /> Add layer
          </button>

          {layers.length > 0 && !enough ? (
            <p className="mt-2 text-[11.5px] text-amber-300">
              These layers make {combos.toLocaleString()} unique pieces — add
              values or layers to reach the supply of {supply.toLocaleString()}.
            </p>
          ) : null}
          {layers.length > 0 && !namesOk ? (
            <p className="mt-2 text-[11.5px] text-ink-400">
              Every layer needs a name and at least one image.
            </p>
          ) : null}

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={
                !dirty || !namesOk || layers.length === 0 || busy !== null
              }
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl border border-ink-700 text-[12.5px] font-extrabold text-white transition hover:border-ink-600 disabled:opacity-50"
            >
              {busy === "save" ? (
                <Loader2 size={13} className="animate-spin" />
              ) : null}
              Save layers
            </button>
            <button
              type="button"
              onClick={() => void generate()}
              disabled={!canGenerate}
              className={cn(
                "inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-white text-[12.5px] font-extrabold text-black transition",
                !canGenerate && "opacity-50",
              )}
            >
              {busy === "generate" ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Sparkles size={13} />
              )}
              Generate {supply.toLocaleString()} pieces
            </button>
          </div>
        </>
      ) : null}

      {note ? (
        <p className="mt-2 text-[12px] text-emerald-300">{note}</p>
      ) : null}
      {error ? <p className="mt-2 text-[12px] text-red-300">{error}</p> : null}
    </section>
  );
}
