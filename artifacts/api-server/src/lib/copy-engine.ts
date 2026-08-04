/**
 * Copy Trading Engine  (v2 — matching-engine integrated)
 *
 * Triggered (fire-and-forget) whenever a master trader's spot order fills.
 * For each active follower the engine:
 *   1. Scales qty proportionally to the follower's allocation + copyRatio
 *   2. Caps qty by maxRiskPerTradePct
 *   3. Places a REAL market order through placeSpotOrder() — same matching
 *      engine, same TDS / GST / fee rules, same ledger entries, same referral
 *      commissions as any spot order placed manually by the user.
 *   4. Updates copy_relations stats (totalCopiedTrades)
 *   5. Updates master trader profile (totalTrades)
 *
 * Using orderPlacer (a lightweight registry in lib/order-placer.ts) rather
 * than importing placeSpotOrder directly breaks the circular import cycle:
 *   routes/orders.ts  →  copy-engine.ts  →  routes/orders.ts  (cycle!)
 * The registry is populated by routes/orders.ts at module-load time, before
 * any trade can arrive, so it is always available at runtime.
 */

import {
  db,
  traderProfilesTable,
  copyRelationsTable,
  usersTable,
} from "@workspace/db";
import { and, eq, sql } from "drizzle-orm";
import { logger } from "./logger";
import { orderPlacer } from "./order-placer";

export interface CopyFillEvent {
  pairId:      number;
  side:        "buy" | "sell";
  filledQty:   number;
  price:       number;
  baseCoinId:  number;
  quoteCoinId: number;
}

const MIN_NOTIONAL_USDT   = 5;   // Skip if notional < $5 to avoid dust trades
const MAX_FOLLOWERS_PER_CALL = 50; // Safety cap — avoid fan-out blowup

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

  // 2. Load active copy relations (followers)
  const relations = await db
    .select()
    .from(copyRelationsTable)
    .where(
      and(
        eq(copyRelationsTable.traderId, profile.id),
        eq(copyRelationsTable.status, "active"),
      ),
    )
    .limit(MAX_FOLLOWERS_PER_CALL);

  if (relations.length === 0) return;

  const masterAum = Math.max(Number(profile.aumUsd) || 1, 1);

  // 3. Mirror the trade for every follower in parallel (fail-safe)
  const results = await Promise.allSettled(
    relations.map((rel) => executeCopyTrade(rel, fill, masterAum)),
  );

  const successes = results.filter(
    (r) => r.status === "fulfilled" && r.value === true,
  ).length;

  for (const r of results) {
    if (r.status === "rejected") {
      logger.error({ err: r.reason }, "copy-engine: follower copy error");
    }
  }

  // 4. Bump master's total trade count once per trigger event
  if (successes > 0) {
    await db
      .update(traderProfilesTable)
      .set({
        totalTrades: sql`${traderProfilesTable.totalTrades} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(traderProfilesTable.id, profile.id));

    logger.info(
      { masterUserId, traderId: profile.id, successes, total: relations.length },
      "copy-engine: trades mirrored via matching engine",
    );
  }
}

async function executeCopyTrade(
  rel: typeof copyRelationsTable.$inferSelect,
  fill: CopyFillEvent,
  masterAum: number,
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
    await orderPlacer.place({
      userId:      rel.followerId,
      vipTier,
      pairId:      fill.pairId,
      side:        fill.side,
      type:        "market",
      qty:         scaledQty,
      isCopyTrade: true,
    });

    // Increment the follower's copy trade counter on the relation
    await db
      .update(copyRelationsTable)
      .set({ totalCopiedTrades: sql`${copyRelationsTable.totalCopiedTrades} + 1` })
      .where(eq(copyRelationsTable.id, rel.id));

    return true;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);

    // Non-fatal errors — skip this follower silently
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
