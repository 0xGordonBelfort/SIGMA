"use client";

// The layers a collection's pieces are built from, and the pictures made of them, as a phone's
// drawer has them (the desktop's panels: collections/CollectionTraitsPanel, CollectionRenderPanel).
// What is changed waits for one slide, and the next slide makes the pieces.

import { useRef } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Loader2, Plus, Trash2 } from "lucide-react";
import type { PictureToolsProps } from "@/components/collections/CollectionRenderPanel";
import type { Layer, LayerToolsProps } from "@/components/collections/CollectionTraitsPanel";
import { count } from "@/components/diamonds/phone/Collections";
import m from "@/components/diamonds/phone/market.module.css";
import { cn } from "@/lib/utils";
import { Act, Tool } from "./ChainTools";
import s from "./manage.module.css";
import { partText } from "./pieces";

const MOST_LAYERS = 50;
const MOST_WEIGHT = 1_000_000;

const plural = (n: number, one: string) => `${count(n)} ${n === 1 ? one : `${one}s`}`;

export function LayerToolsView({ layers, supply, generated, combos, dirty, namesOk, busy, error, edit, addImages, onSave, onGenerate, onAgain }: LayerToolsProps) {
  if (!layers) {
    return error ? (
      <Tool name="Layers" error={error}>
        <button type="button" className={s.button} onClick={onAgain}>
          Try again
        </button>
      </Tool>
    ) : null;
  }
  const locked = generated > 0;
  const enough = combos >= supply;
  const need = layers.length === 0 ? null : !namesOk ? "Every layer needs a name and a picture" : !enough ? `That makes ${count(combos)} of the ${count(supply)} it needs` : null;
  const line = locked ? `${plural(generated, "piece")} made from them` : layers.length > 0 ? `They can make ${plural(combos, "different piece")}` : "What its pieces are built from, one on the other";
  const change = (at: number, next: (layer: Layer) => Layer) => edit((all) => all.map((layer, i) => (i === at ? next(layer) : layer)));
  return (
    <Tool name="Layers" line={line} error={error}>
      {layers.map((layer, i) => (
        <OneLayer
          key={i}
          layer={layer}
          at={i}
          last={i === layers.length - 1}
          locked={locked}
          uploading={busy === "upload"}
          free={busy === null}
          onChange={(next) => change(i, next)}
          onMove={(by) =>
            edit((all) => {
              [all[i + by], all[i]] = [all[i], all[i + by]];
              return all;
            })
          }
          onRemove={() => edit((all) => all.filter((_, j) => j !== i))}
          onImages={(files) => addImages(i, files)}
        />
      ))}
      {locked ? null : (
        <button type="button" className={s.button} disabled={layers.length >= MOST_LAYERS} onClick={() => edit((all) => [...all, { name: "", required: true, values: [] }])}>
          <Plus size={19} strokeWidth={2.4} aria-hidden="true" />
          Add a layer
        </button>
      )}
      {!locked && need ? <p className={s.need}>{need}</p> : null}
      {locked || layers.length === 0 ? null : dirty || busy === "save" ? (
        <Act label="Slide to save" doing={"Saving\u2026"} busy={busy === "save"} free={namesOk && busy === null} onConfirm={onSave} />
      ) : namesOk && enough ? (
        <Act label={`Slide to make ${plural(supply, "piece")}`} doing={"Making them\u2026"} busy={busy === "generate"} free={busy === null} onConfirm={onGenerate} />
      ) : null}
    </Tool>
  );
}

function OneLayer({
  layer,
  at,
  last,
  locked,
  uploading,
  free,
  onChange,
  onMove,
  onRemove,
  onImages,
}: {
  layer: Layer;
  at: number;
  last: boolean;
  locked: boolean;
  uploading: boolean;
  free: boolean;
  onChange: (next: (layer: Layer) => Layer) => void;
  onMove: (by: 1 | -1) => void;
  onRemove: () => void;
  onImages: (files: FileList | null) => void;
}) {
  const files = useRef<HTMLInputElement>(null);
  const total = layer.values.reduce((sum, v) => sum + v.weight, 0);
  const part = (v: Layer["values"][number]) => (total > 0 ? partText((v.weight / total) * 100) : "");
  const value = (j: number, next: Partial<Layer["values"][number]>) => onChange((l) => ({ ...l, values: l.values.map((v, k) => (k === j ? { ...v, ...next } : v)) }));
  return (
    <div className={s.layer}>
      <div className={s.layerTop}>
        {locked ? (
          <span className={s.field}>{layer.name}</span>
        ) : (
          <>
            <input className={s.field} value={layer.name} maxLength={48} aria-label={`Layer ${at + 1}`} placeholder={at === 0 ? "Background" : `Layer ${at + 1}`} onChange={(e) => onChange((l) => ({ ...l, name: e.target.value }))} />
            <button type="button" className={s.icon} aria-label="Remove layer" onClick={onRemove}>
              <Trash2 size={18} strokeWidth={2.1} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      {layer.values.map((v, j) => (
        <div key={j} className={cn(s.value, !locked && s.open)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={v.imageUrl} alt="" className={s.valuePic} />
          {locked ? (
            <span className={s.valueWords}>
              <span className={s.bare}>{v.name}</span>
              <span className={s.weight}>{part(v)}</span>
            </span>
          ) : (
            <>
              <span className={s.valueWords}>
                <input className={s.bare} value={v.name} maxLength={48} aria-label="Name" onChange={(e) => value(j, { name: e.target.value })} />
                <label className={s.weight}>
                  Weight
                  <input
                    inputMode="numeric"
                    value={v.weight}
                    onChange={(e) => value(j, { weight: Math.max(1, Math.min(MOST_WEIGHT, Math.floor(Number(e.target.value.replace(/\D/g, "")) || 1))) })}
                    onFocus={(e) => e.target.select()}
                  />
                  <span>{part(v)}</span>
                </label>
              </span>
              <button type="button" className={s.icon} aria-label={`Remove ${v.name}`} onClick={() => onChange((l) => ({ ...l, values: l.values.filter((_, k) => k !== j) }))}>
                <Trash2 size={17} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      ))}
      {locked ? null : (
        <>
          <button type="button" className={s.add} disabled={!free} onClick={() => files.current?.click()}>
            {uploading ? <Loader2 size={18} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={18} strokeWidth={2.1} aria-hidden="true" />}
            Add pictures
          </button>
          <input
            ref={files}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              onImages(e.target.files);
              e.currentTarget.value = "";
            }}
          />
          <div className={s.layerFoot}>
            <button type="button" role="switch" aria-checked={!layer.required} className={s.toggle} onClick={() => onChange((l) => ({ ...l, required: !l.required }))}>
              <span className={cn(s.track, !layer.required && s.trackOn)} aria-hidden="true">
                <span />
              </span>
              Can be left out
            </button>
            <button type="button" className={s.icon} aria-label="Move back" disabled={at === 0} onClick={() => onMove(-1)}>
              <ArrowUp size={18} strokeWidth={2.2} aria-hidden="true" />
            </button>
            <button type="button" className={s.icon} aria-label="Move forward" disabled={last} onClick={() => onMove(1)}>
              <ArrowDown size={18} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function PictureToolsView({ total, rendered, percent, done, running, failed, busy, error, onStart, onStop }: PictureToolsProps) {
  return (
    <Tool name="Pictures" line={done ? `All ${count(total)} are made` : `${count(rendered)} of ${count(total)} made`} error={error ?? (failed ? "They couldn't all be made." : null)}>
      {done ? null : (
        <div className={cn(m.bar, s.bar)} role="img" aria-label={`${percent}% made`}>
          <span style={{ width: `${percent}%` }} />
        </div>
      )}
      {done ? null : running ? (
        <button type="button" className={s.button} disabled={busy} onClick={onStop}>
          Stop
        </button>
      ) : (
        <Act label={rendered > 0 ? "Slide to make the rest" : "Slide to make them"} doing={"Starting\u2026"} busy={busy} free onConfirm={onStart} />
      )}
    </Tool>
  );
}
