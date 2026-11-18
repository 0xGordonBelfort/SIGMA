// One shared WebSocket to Hyperliquid's public feed, with reference-counted
// subscriptions, a heartbeat and reconnect. READ-ONLY market data only.
import { HL_ENDPOINTS } from "../config";

type Sub = { type: "candle"; coin: string; interval: string } | { type: "l2Book"; coin: string };
type Handler = (data: unknown) => void;

const keyOf = (s: Sub) => (s.type === "candle" ? `candle:${s.coin}:${s.interval}` : `l2Book:${s.coin}`);

let socket: WebSocket | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let attempts = 0;
const subs = new Map<string, { sub: Sub; handlers: Set<Handler> }>();

function send(msg: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}

function connect() {
  if (socket || typeof WebSocket === "undefined") return;
  const ws = new WebSocket(HL_ENDPOINTS.ws);
  socket = ws;
  ws.onopen = () => {
    attempts = 0;
    for (const { sub } of subs.values()) send({ method: "subscribe", subscription: sub });
    // The server drops a connection that is silent for 60s.
    heartbeat = setInterval(() => send({ method: "ping" }), 30_000);
  };
  ws.onmessage = (ev) => {
    let msg: { channel?: string; data?: unknown };
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    const d = msg.data as { s?: string; i?: string; coin?: string } | undefined;
    if (!d) return;
    const key =
      msg.channel === "candle"
        ? `candle:${d.s}:${d.i}`
        : msg.channel === "l2Book"
          ? `l2Book:${d.coin}`
          : null;
    if (key) subs.get(key)?.handlers.forEach((h) => h(msg.data));
  };
  ws.onclose = () => {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = null;
    socket = null;
    if (subs.size === 0) return;
    attempts += 1;
    retry = setTimeout(connect, Math.min(15_000, 500 * 2 ** attempts));
  };
  ws.onerror = () => ws.close();
}

export function subscribe(sub: Sub, handler: Handler): () => void {
  const key = keyOf(sub);
  let entry = subs.get(key);
  if (!entry) {
    entry = { sub, handlers: new Set() };
    subs.set(key, entry);
    send({ method: "subscribe", subscription: sub });
  }
  entry.handlers.add(handler);
  connect();
  return () => {
    const e = subs.get(key);
    if (!e) return;
    e.handlers.delete(handler);
    if (e.handlers.size > 0) return;
    subs.delete(key);
    send({ method: "unsubscribe", subscription: sub });
    if (subs.size === 0) {
      if (retry) clearTimeout(retry);
      socket?.close();
    }
  };
}
