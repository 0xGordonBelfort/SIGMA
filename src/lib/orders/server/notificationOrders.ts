// Spot orders: the orders behind a page of bell rows. Server only.
//
// An SPOT_ORDER bell row carries no order of its own: the Notification table
// has no order column, on purpose, so that every existing read of the bell is
// untouched whether or not the orders tables exist yet. The link is the other
// way round: the line of the order's history that wrote the row keeps the
// row's id (SpotOrderEvent.notificationId). So the bell's two readers (the
// page and GET /api/notifications) read their rows exactly as before and then
// ask here, once, for the orders behind the SPOT_ORDER ones.
//
// ── IT NEVER THROWS ──
// The orders tables are created by hand, after this code is already running.
// Until then, and whenever the read fails for any other reason, the answer is
// an empty map and the bell renders as it always has: a SPOT_ORDER row with
// no order falls back to its own truthful line (NotificationRow). A bell that
// failed because an order could not be read would be the worse fault.
//
// It only reads. Nothing but the store writes the orders tables.

import "server-only";
import type { SpotOrderKind, SpotOrderStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MONEY_SPENT } from "../copy";
import { MOVE_EVENT } from "../machine";
import type { OrderNotice } from "../notice";
import type { OrderKind, OrderStatus } from "../types";
import { filledAs } from "../view";
import { ASSET_KIND_FROM_ROW, numberOf, rawOf } from "./prismaRows";

// The database's spellings, as the contract's. Typed by the database's own
// enums, so a kind or a status added there does not build until it is here.
const KIND: Record<SpotOrderKind, OrderKind> = {
  LIMIT_BUY: "limit-buy",
  LIMIT_SELL: "limit-sell",
  TAKE_PROFIT: "take-profit",
  STOP_LOSS: "stop-loss",
};
const STATUS: Record<SpotOrderStatus, OrderStatus> = {
  OPEN: "open",
  TRIGGERED: "triggered",
  FILLING: "filling",
  FILLED: "filled",
  FAILED: "failed",
  CANCELLED: "cancelled",
  EXPIRED: "expired",
};

/** More ids than one page of the bell ever holds. */
const MOST = 200;

/**
 * The order behind each of these bell rows, keyed by the row's id, as it is
 * NOW (the line is worded from the order's present state, notice.ts), and
 * whether that order has had news since, with a row of its own. A row with no
 * order, or whose order could not be read, is simply not in the map.
 *
 * The caller passes ids of rows it has already read for its own viewer. An
 * order is still only returned where the row's recipient is the order's
 * owner: nothing of anyone else's order passes through here.
 */
export async function ordersForNotifications(notificationIds: readonly string[]): Promise<Map<string, OrderNotice>> {
  const out = new Map<string, OrderNotice>();
  if (notificationIds.length === 0) return out;
  try {
    const ids = [...new Set(notificationIds)].slice(0, MOST);
    const rows = await prisma.spotOrderEvent.findMany({
      where: { notificationId: { in: ids } },
      select: {
        notificationId: true,
        type: true,
        detail: true,
        notification: { select: { recipientId: true } },
        order: {
          select: {
            id: true, userId: true, kind: true, status: true, chain: true, address: true, label: true, levelUsd: true,
            tpPct: true, slPct: true, assetKind: true, sizeUsd: true, filledUsd: true, filledQuoteRaw: true, filledTokens: true, sharesPerToken: true, filledAt: true,
            // Its newest news.
            events: { where: { notificationId: { not: null } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { notificationId: true } },
          },
        },
      },
    });
    for (const row of rows) {
      if (!row.notificationId || !row.order || !row.notification) continue;
      if (row.notification.recipientId !== row.order.userId) continue;
      const kind = KIND[row.order.kind];
      const status = STATUS[row.order.status];
      if (!kind || !status) continue;
      const { assetKind, sizeUsd, filledUsd, filledQuoteRaw, filledTokens, sharesPerToken } = row.order;
      const traded = filledAs({
        kind,
        status,
        assetKind: ASSET_KIND_FROM_ROW[assetKind],
        sizeUsd: numberOf(sizeUsd),
        filledUsd: numberOf(filledUsd),
        filledQuoteRaw: rawOf(filledQuoteRaw),
        filledTokens: numberOf(filledTokens),
        sharesPerToken: numberOf(sharesPerToken),
      });
      out.set(row.notificationId, {
        id: row.order.id,
        kind,
        status,
        chain: row.order.chain,
        address: row.order.address,
        label: row.order.label,
        // In full and never with an exponent: the level as it is kept.
        levelUsd: row.order.levelUsd.toFixed(),
        ended: row.type === MOVE_EVENT.expire,
        past: row.order.events[0]?.notificationId !== row.notificationId,
        carried: row.order.tpPct !== null || row.order.slPct !== null,
        spent: row.type === MOVE_EVENT["hand-back"] && row.detail?.endsWith(MONEY_SPENT) === true,
        filledUsd: traded.usd,
        filledPriceUsd: traded.priceUsd,
        filledAt: row.order.filledAt?.getTime() ?? null,
      });
    }
    return out;
  } catch {
    // The tables are not there yet, or the read failed. The bell goes on.
    return new Map<string, OrderNotice>();
  }
}
