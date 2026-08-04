/**
 * Copy Trading Engine  (v3 — fully integrated)
 *
 * Triggered (fire-and-forget) whenever a master trader's spot order fills.
 *
 * v3 upgrades over v2:
 *  ① Unlimited follower fan-out — paginated in batches of BATCH_SIZE (was
 *    capped at first 50 forever).
 *  ② Real-time history — every executed copy trade is inserted into
 *    copy_trade_history so the admin panel shows live data, not only seeded rows.
 *  ③ Relation PnL tracking — copyRelations.totalPnlUsd is updated per trade
 *    (slippage vs master fill price: positive = follower got a better fill).
 *  ④ Trader profile PnL — traderProfiles.totalPnlUsd accumulates per trigger.
 *  ⑤ Stats recompute — winRatePct, pnl30dPct, pnl90dPct, pnlAllTimePct are
 *    recomputed from live history after every successful trigger event.
 *
 * Architecture note:
 *   Using orderPlacer (a lightweight registry in lib/order-placer.ts) rather
 *   than importing placeSpotOrder directly breaks the circular import cycle:
 *     routes/orders.ts  →  copy-engine.ts  →  routes/orders.ts  (cycle!)
 *   The registry is populated by routes/orders.ts at module-load time, before
 *   any trade can arrive, so it is always available at runtime.
 */

import {
  db,
  traderProfilesTable,
  copyRelationsTable,
  copyTradeHistoryTable,
  pairsTable,
  usersTable,
} from "@workspace/db";
import { and, eq, gte, sql } from "drizzle-orm";
import { logger } from "./logger";
import { orderPlacer } from "./order-placer";

// ─── Types ───────────────────────────────────────────────────────────────────

export interface CopyFillEvent {
  pairId:      number;
  side:        "buy" | "sell";
  filledQty:   number;
  price:       number;   // master's average fill price
  baseCoinId:  number;
  quoteCoinId: number;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const MIN_NOTIONAL_USDT = 5;   // skip dust trades < $5
const BATCH_SIZE        = 50;  // process followers in pages of 50 (no hard cap)

// ─── Main trigger ────────────────────────────────────────────────────────────

export async function triggerCopyTrades(
  masterUserId: number,
  fill: CopyFillEvent,
): Promise<void> {
  // 1. Find active trader profile for this master
  const [profile] = await db
    .select()
    .from(traderProfilesTable)
    .where(
      and(
        eq(traderProfilesTable.userId, masterUserId),
        eq(traderProfilesTable.isActive, true),
      ),
    )
    .limit(1);

  if (!profile) return; // master has no copy-trading profile

  // 2. Resolve the pair symbol once (used in history records)
  const [pair] = await db
    .select({ symbol: pairsTable.symbol })
    .from(pairsTable)
    .where(eq(pairsTable.id, fill.pairId))
    .limit(1);

  const pairSymbol = pair?.symbol ?? String(fill.pairId);
  const masterAum  = Math.max(Number(profile.aumUsd) || 1, 1);

  // 3. Process ALL active followers in pages of BATCH_SIZE
  let offset         = 0;
  let totalSuccesses = 0;
  let totalFollowers = 0;

  while (true) {
    const relations = await db
      .select()
      .from(copyRelationsTable)
      .where(
        and(
          eq(copyRelationsTable.traderId, profile.id),
          eq(copyRelationsTable.status, "active"),
        ),
      )
      .orderBy(copyRelationsTable.id) // stable order for pagination
      .limit(BATCH_SIZE)
      .offset(offset);

    if (relations.length === 0) break;

    totalFollowers += relations.length;

    // Mirror trade for every follower in this batch (fail-safe)
    const results = await Promise.allSettled(
      relations.map((rel) =>
        executeCopyTrade(rel, fill, masterAum, pairSymbol, profile.id),
      ),
    );

    for (const r of results) {
      if (r.status === "fulfilled" && r.value) {
        totalSuccesses++;
      } else if (r.status === "rejected") {
        logger.error({ err: r.reason }, "copy-engine: follower copy error");
      }
    }

    if (relations.length < BATCH_SIZE) break; // last page
    offset += BATCH_SIZE;
  }

  if (totalFollowers === 0) return;

  // 4. Bump master's total trade count once per trigger event
  if (totalSuccesses > 0) {
    await db
      .update(traderProfilesTable)
      .set({
        totalTrades: sql`${traderProfilesTable.totalTrades} + 1`,
        updatedAt:   new Date(),
      })
      .where(eq(traderProfilesTable.id, profile.id));

    // 5. Recompute aggregated stats from live history
    await recomputeTraderStats(profile.id);

    logger.info(
      {
        masterUserId,
        traderId:  profile.id,
        successes: totalSuccesses,
        total:     totalFollowers,
        pair:      pairSymbol,
      },
      "copy-engine: trades mirrored via matching engine",
    );
  }
}

// ─── Per-follower execution ───────────────────────────────────────────────────

async function executeCopyTrade(
  rel:         typeof copyRelationsTable.$inferSelect,
  fill:        CopyFillEvent,
  masterAum:   number,
  pairSymbol:  string,
  traderId:    number,
): Promise<boolean> {
  const alloc   = Number(rel.allocationUsd);
  const ratio   = Number(rel.copyRatio);
  const maxRisk = Number(rel.maxRiskPerTradePct);

  // Scale qty: follower's share of master AUM × copy ratio
  const scaleFactor = (alloc / masterAum) * ratio;
  let scaledQty = fill.filledQty * scaleFactor;

  // Hard cap: never risk more than maxRiskPerTradePct of allocation per trade
  const maxNotional = alloc * (maxRisk / 100);
  scaledQty = Math.min(scaledQty, maxNotional / fill.price);

  // Dust guard
  const notional = scaledQty * fill.price;
  if (notional < MIN_NOTIONAL_USDT) return false;

  // Normalise to 8 d.p.
  scaledQty = Math.round(scaledQty * 1e8) / 1e8;
  if (scaledQty <= 0) return false;

  // Fetch follower's VIP tier so fee rates are calculated correctly
  const [follower] = await db
    .select({ vipTier: usersTable.vipTier })
    .from(usersTable)
    .where(eq(usersTable.id, rel.followerId))
    .limit(1);

  const vipTier = Number(follower?.vipTier ?? 0);

  try {
    // Place a real market order through the spot matching engine.
    //  • Locks follower's balance (same as a manual order)
    //  • Matches against the live orderbook (bot liquidity + real resting orders)
    //  • Applies TDS on sell side, trading fee, GST, referral commission — all
    //    identically to a manually placed spot order
    //  • isCopyTrade=true prevents triggerCopyTrades from being called again
    //    inside placeSpotOrder (infinite-loop guard)
    const { order } = await orderPlacer.place({
      userId:      rel.followerId,
      vipTier,
      pairId:      fill.pairId,
      side:        fill.side,
      type:        "market",
      qty:         scaledQty,
      isCopyTrade: true,
    });

    // ── Resolve actual fill data ─────────────────────────────────────────────
    // `order` is the refreshed row post-match (avgPrice + filledQty are live).
    const copyFillPrice = Number(order?.avgPrice) > 0
      ? Number(order.avgPrice)
      : fill.price;
    const copyFilledQty = Number(order?.filledQty) > 0
      ? Number(order.filledQty)
      : scaledQty;

    // ── Slippage-based PnL ───────────────────────────────────────────────────
    // Positive → follower got a BETTER fill than master (price improvement).
    // Negative → follower paid more (slippage).
    let pnlUsd: number;
    if (fill.side === "buy") {
      // BUY: lower fill price = better for follower
      pnlUsd = (fill.price - copyFillPrice) * copyFilledQty;
    } else {
      // SELL: higher fill price = better for follower
      pnlUsd = (copyFillPrice - fill.price) * copyFilledQty;
    }

    const pnlPct  = fill.price > 0
      ? (pnlUsd / (fill.price * copyFilledQty)) * 100
      : 0;
    const outcome = pnlUsd >= 0 ? "win" : "loss";
    const now     = new Date();

    // ── ① Insert live history record ─────────────────────────────────────────
    await db.insert(copyTradeHistoryTable).values({
      traderId,
      pair:       pairSymbol,
      side:       fill.side,
      tradeType:  "spot",
      leverage:   "1",
      entryPrice: String(fill.price),
      exitPrice:  String(copyFillPrice),
      qty:        String(copyFilledQty),
      pnlUsd:     pnlUsd.toFixed(8),
      pnlPct:     pnlPct.toFixed(4),
      feeUsd:     "0",   // fees already deducted by the matching engine
      outcome,
      openedAt:   now,
      closedAt:   now,
    });

    // ── ② Update relation counters (trade count + running PnL) ───────────────
    await db
      .update(copyRelationsTable)
      .set({
        totalCopiedTrades: sql`${copyRelationsTable.totalCopiedTrades} + 1`,
        totalPnlUsd:       sql`${copyRelationsTable.totalPnlUsd} + ${pnlUsd.toFixed(8)}`,
      })
      .where(eq(copyRelationsTable.id, rel.id));

    // ── ③ Accumulate on trader profile ───────────────────────────────────────
    await db
      .update(traderProfilesTable)
      .set({
        totalPnlUsd: sql`${traderProfilesTable.totalPnlUsd} + ${pnlUsd.toFixed(8)}`,
      })
      .where(eq(traderProfilesTable.id, traderId));

    return true;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);

    // Non-fatal — skip this follower silently
    const isSkippable =
      msg.includes("insufficient") ||
      msg.includes("Insufficient") ||
      msg.includes("Min qty") ||
      msg.includes("too small") ||
      msg.includes("Market price unavailable") ||
      msg.includes("Trading disabled") ||
      msg.includes("Trading not yet started") ||
      msg.includes("Pair not found");

    if (isSkippable) {
      logger.debug(
        { followerId: rel.followerId, msg },
        "copy-engine: skip — order rejected",
      );
      return false;
    }

    // Everything else bubbles up to be logged as an error by the caller
    throw err;
  }
}

// ─── Stats recompute ─────────────────────────────────────────────────────────
// Called once per trigger event (not per follower) to keep DB writes minimal.
// Recalculates winRatePct, pnl30dPct, pnl90dPct, pnlAllTimePct from live history.

async function recomputeTraderStats(traderId: number): Promise<void> {
  const now     = new Date();
  const ago30d  = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const ago90d  = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

  // Single query: all-time totals + windowed sums
  const [all] = await db
    .select({
      totalTrades: sql<number>`count(*)::int`,
      wins:        sql<number>`count(*) filter (where outcome = 'win')::int`,
      totalPnl:    sql<string>`coalesce(sum(pnl_usd), 0)::text`,
    })
    .from(copyTradeHistoryTable)
    .where(eq(copyTradeHistoryTable.traderId, traderId));

  if (!all || all.totalTrades === 0) return;

  const [w30] = await db
    .select({
      pnlSum:  sql<string>`coalesce(sum(pnl_usd), 0)::text`,
      absBase: sql<string>`coalesce(sum(entry_price * qty), 1)::text`,
    })
    .from(copyTradeHistoryTable)
    .where(
      and(
        eq(copyTradeHistoryTable.traderId, traderId),
        gte(copyTradeHistoryTable.closedAt, ago30d),
      ),
    );

  const [w90] = await db
    .select({
      pnlSum:  sql<string>`coalesce(sum(pnl_usd), 0)::text`,
      absBase: sql<string>`coalesce(sum(entry_price * qty), 1)::text`,
    })
    .from(copyTradeHistoryTable)
    .where(
      and(
        eq(copyTradeHistoryTable.traderId, traderId),
        gte(copyTradeHistoryTable.closedAt, ago90d),
      ),
    );

  const winRate     = (all.wins / all.totalTrades) * 100;
  const pnl30dPct   = w30 ? (Number(w30.pnlSum) / Math.max(Number(w30.absBase), 1)) * 100 : 0;
  const pnl90dPct   = w90 ? (Number(w90.pnlSum) / Math.max(Number(w90.absBase), 1)) * 100 : 0;
  const allTimePnl  = Number(all.totalPnl);
  const allTimeBase = w90 ? Math.max(Number(w90.absBase), 1) : 1; // best proxy available
  const pnlAllTime  = (allTimePnl / allTimeBase) * 100;

  await db
    .update(traderProfilesTable)
    .set({
      winRatePct:     winRate.toFixed(2),
      pnl30dPct:      pnl30dPct.toFixed(4),
      pnl90dPct:      pnl90dPct.toFixed(4),
      pnlAllTimePct:  pnlAllTime.toFixed(4),
      updatedAt:      now,
    })
    .where(eq(traderProfilesTable.id, traderId));
}
