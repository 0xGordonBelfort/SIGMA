"use client";

// The pile openPerson keeps, drawn: somebody's drawer, a position over it, its chart over that.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Door } from "@/components/post/phone/door";
import { useOnTop } from "@/components/post/phone/onTop";
import { TagDoor } from "@/components/post/phone/TagDoor";
import { ScrollLock } from "@/components/token/phone/ScrollLock";
import { cardOf } from "./chartOf";
import { LayerRoot } from "./layerRoot";
import { closeLayer, openPerson, useLayers, type Layer } from "./openPerson";
import { PersonDrawer, type Reader } from "./PersonDrawer";
import p from "./personDrawer.module.css";
import { PositionDrawer } from "./PositionDrawer";

export function PersonLayers({ me }: { me: Reader }) {
  const layers = useLayers();
  const chartAt = layers.findIndex((l) => l.kind === "chart" || l.kind === "tag");
  useOnTop();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const top = layers[layers.length - 1];
      if (e.key !== "Escape" || !top || top.kind === "chart" || top.kind === "tag") return;
      // Something opened from it is up: that goes first.
      const root = document.getElementById(rootId(top.id));
      if (root && root.querySelectorAll("[role=dialog]").length > 1) return;
      closeLayer(top.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layers]);
  return (
    <>
      {layers.map((l, at) =>
        l.kind === "chart" ? (
          <Chart key={l.id} layer={l} />
        ) : l.kind === "tag" ? (
          <Tag key={l.id} layer={l} />
        ) : (
          <Sheet key={l.id} id={l.id} hidden={at < chartAt}>
            {l.kind === "person" ? <PersonOf layer={l} me={me} /> : <PositionOf layer={l} under={layers[at - 1]} me={me} />}
          </Sheet>
        )
      )}
      <ScrollLock />
    </>
  );
}

const rootId = (id: number) => `person-layer-${id}`;

function Sheet({ id, hidden, children }: { id: number; hidden: boolean; children: ReactNode }) {
  const [node, setNode] = useState<HTMLElement | null>(null);
  return createPortal(
    <div ref={setNode} id={rootId(id)} className={p.root} style={hidden ? { display: "none" } : undefined}>
      {node ? <LayerRoot value={node}>{children}</LayerRoot> : null}
    </div>,
    document.body
  );
}

function PersonOf({ layer, me }: { layer: Extract<Layer, { kind: "person" }>; me: Reader }) {
  const close = useCallback(() => closeLayer(layer.id), [layer.id]);
  return <PersonDrawer username={layer.username} me={me} onClose={close} />;
}

function PositionOf({ layer, under, me }: { layer: Extract<Layer, { kind: "position" }>; under: Layer | undefined; me: Reader }) {
  const close = useCallback(() => closeLayer(layer.id), [layer.id]);
  // Opened from their drawer: that is the one under it.
  const theirs = under?.kind === "person" && under.username.toLowerCase() === layer.username.toLowerCase();
  return (
    <PositionDrawer
      username={layer.username}
      me={me}
      position={layer.position}
      open={layer.open}
      onPerson={() => (theirs ? close() : openPerson(layer.username))}
      onClose={close}
    />
  );
}

function Tag({ layer }: { layer: Extract<Layer, { kind: "tag" }> }) {
  const gone = useCallback(() => closeLayer(layer.id), [layer.id]);
  return <TagDoor ticker={layer.ticker} onGone={gone} />;
}

function Chart({ layer }: { layer: Extract<Layer, { kind: "chart" }> }) {
  const ask = useMemo(() => cardOf(layer.on), [layer.on]);
  const gone = useCallback(() => closeLayer(layer.id), [layer.id]);
  return <Door.Component ask={ask} onGone={gone} />;
}
