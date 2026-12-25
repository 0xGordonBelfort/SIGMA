// One shared WebSocket to Hyperliquid's public feed, with reference-counted
// subscriptions, a heartbeat and reconnect. READ-ONLY market data only: it
// sends subscribe / unsubscribe / ping and nothing else, and must never sign,
// carry wallet code or talk to any endpoint but the two in ../config: the
// test network's feed, and mainnet's PUBLIC feed for markets the test network
// does not list (readNetwork.ts). One socket per network, opened on demand.
//
// One handler per key gets the server's answer to the subscribe (the
// activeAssetCtx snapshot, the trades backlog); a handler that joins a key
// later is handed the last message seen for it instead — see REPLAY_TO_LATE.
import { HL_ENDPOINTS, HL_MAINNET_WS_URL } from "../config";
import { readsFromMainnet } from "./readNetwork";
import type { VenueNet } from "./readBudget";

export type Sub =
  | { type: "candle"; coin: string; interval: string }
  | { type: "l2Book"; coin: string }
  | { type: "trades"; coin: string }
  | { type: "bbo"; coin: string }
  | { type: "activeAssetCtx"; coin: string };
type Handler = (data: unknown) => void;
type ConnectionHandler = (open: boolean) => void;

const keyOf = (s: Sub) => (s.type === "candle" ? `candle:${s.coin}:${s.interval}` : `${s.type}:${s.coin}`);

/** The key a server message belongs to, or null for channels nobody routes
 *  (pong, subscriptionResponse, anything unknown). */
function keyOfMessage(channel: string | undefined, data: unknown): string | null {
  if (data == null || typeof data !== "object") return null;
  switch (channel) {
    case "candle": {
      const d = data as { s?: string; i?: string };
      return `candle:${d.s}:${d.i}`;
    }
    case "trades": {
      // The only channel whose payload is an ARRAY, so the coin sits on the
      // elements. One message never mixes coins.
      const first = Array.isArray(data) ? (data[0] as { coin?: unknown } | undefined) : undefined;
      return typeof first?.coin === "string" ? `trades:${first.coin}` : null;
    }
    case "l2Book":
    case "bbo":
    case "activeAssetCtx":
      return `${channel}:${(data as { coin?: string }).coin}`;
    default:
      return null;
  }
}

// How long an idle socket is kept before it is closed. A market switch drops
// every subscription and adds the next market's in the same React commit;
// closing at once would cost a reconnect (and its backoff) on each switch.
const IDLE_CLOSE_MS = 250;

// Feeds whose latest message is a complete, still-true statement on its own
// (the current best quote, the current context, the most recent trades), so
// it can seed a handler that joins after the server's own snapshot has gone
// by. The server only answers a subscribe MESSAGE, and none is sent for a key
// that is already live. Candles and l2Book keep their original behaviour.
const REPLAY_TO_LATE: ReadonlySet<Sub["type"]> = new Set(["trades", "bbo", "activeAssetCtx"]);

interface Entry {
  sub: Sub;
  handlers: Set<Handler>;
  /** Last message for this key on the CURRENT socket; undefined before one. */
  last?: unknown;
}

interface Feed {
  subscribe(sub: Sub, handler: Handler): () => void;
  onConnection(handler: ConnectionHandler): () => void;
}

function createFeed(url: string): Feed {
  let socket: WebSocket | null = null;
  // The socket this feed closed for being idle, until its close completes.
  let idleClosed: WebSocket | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let idleClose: ReturnType<typeof setTimeout> | null = null;
  let attempts = 0;
  const subs = new Map<string, Entry>();
  const connectionHandlers = new Set<ConnectionHandler>();

  const isOpen = () => typeof WebSocket !== "undefined" && socket?.readyState === WebSocket.OPEN;

  function send(msg: unknown) {
    if (isOpen()) socket!.send(JSON.stringify(msg));
  }

  function connect() {
    if (socket || typeof WebSocket === "undefined") return;
    const ws = new WebSocket(url);
    socket = ws;
    ws.onopen = () => {
      attempts = 0;
      for (const { sub } of subs.values()) send({ method: "subscribe", subscription: sub });
      // The server drops a connection that is silent for 60s.
      heartbeat = setInterval(() => send({ method: "ping" }), 30_000);
      connectionHandlers.forEach((h) => h(true));
    };
    ws.onmessage = (ev) => {
      let msg: { channel?: string; data?: unknown };
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const key = keyOfMessage(msg.channel, msg.data);
      const entry = key ? subs.get(key) : undefined;
      if (!entry) return;
      if (REPLAY_TO_LATE.has(entry.sub.type)) entry.last = msg.data;
      entry.handlers.forEach((h) => h(msg.data));
    };
    ws.onclose = () => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      socket = null;
      const wasIdleClose = idleClosed === ws;
      if (wasIdleClose) idleClosed = null;
      // What was last heard on a dead socket is not what a new one will say.
      for (const entry of subs.values()) entry.last = undefined;
      connectionHandlers.forEach((h) => h(false));
      if (subs.size === 0) return;
      if (wasIdleClose) {
        // A subscribe arrived while our own idle close was still completing.
        // Nothing failed, so there is nothing to back off from.
        connect();
        return;
      }
      attempts += 1;
      retry = setTimeout(connect, Math.min(15_000, 500 * 2 ** attempts));
    };
    ws.onerror = () => ws.close();
  }

  function subscribe(sub: Sub, handler: Handler): () => void {
    const key = keyOf(sub);
    if (idleClose) clearTimeout(idleClose);
    idleClose = null;
    let entry = subs.get(key);
    if (!entry) {
      entry = { sub, handlers: new Set() };
      subs.set(key, entry);
      send({ method: "subscribe", subscription: sub });
    } else if (entry.last !== undefined) {
      // Late joiner: after this call returns (so the caller holds its
      // unsubscribe first), and only if it is still subscribed by then.
      const joined = entry;
      queueMicrotask(() => {
        if (joined.last !== undefined && subs.get(key) === joined && joined.handlers.has(handler)) handler(joined.last);
      });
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
        if (idleClose) clearTimeout(idleClose);
        idleClose = setTimeout(() => {
          idleClose = null;
          if (subs.size > 0 || !socket) return;
          // Only a socket that was healthy counts as closed by us: one already
          // closing after an error must still go through the backoff.
          if (socket.readyState <= WebSocket.OPEN) idleClosed = socket;
          socket.close();
        }, IDLE_CLOSE_MS);
      }
    };
  }

  function onConnection(handler: ConnectionHandler): () => void {
    connectionHandlers.add(handler);
    handler(isOpen());
    return () => {
      connectionHandlers.delete(handler);
    };
  }

  return { subscribe, onConnection };
}

const testnetFeed = createFeed(HL_ENDPOINTS.ws);
const mainnetFeed = createFeed(HL_MAINNET_WS_URL);
/** The feed a coin's read-only data comes from (readNetwork.ts), decided at
 *  subscribe time: the unsubscribe always goes back to the same socket. */
const feedFor = (coin: string | undefined, net?: VenueNet) =>
  (net ? net === "mainnet" : !!coin && readsFromMainnet(coin)) ? mainnetFeed : testnetFeed;

/** `net` names the network outright, for a reader that shows the real market
 *  whatever the test network lists (the phone's market page). */
export function subscribe(sub: Sub, handler: Handler, net?: VenueNet): () => void {
  return feedFor(sub.coin, net).subscribe(sub, handler);
}

/** Reports whether the socket `coin`'s data comes over is open: once straight
 *  away, then on every open and close. With no coin, the test network's. It
 *  only listens — it never opens the socket or keeps it alive; subscriptions
 *  do that. */
export function onConnection(handler: ConnectionHandler, coin?: string, net?: VenueNet): () => void {
  return feedFor(coin, net).onConnection(handler);
}
