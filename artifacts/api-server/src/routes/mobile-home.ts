/**
 * Mobile home screen aggregated data routes
 *
 *   GET /mobile/home         — single call returns portfolio + markets + news + banners
 *   GET /mobile/market-overview — compact market overview (top coins + indices)
 *   GET /mobile/quick-balance   — wallet balances only (fast)
 *
 * Designed to minimize round-trips on app launch.
 */
import { Router, type IRouter } from "express";
import { desc, eq, inArray } from "drizzle-orm";
import {
  db,
  coinsTable,
  walletsTable,
  userNotificationsTable,
  userProfilesTable,
  userPreferencesTable,
  userOnboardingTable,
} from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import { getRedis } from "../lib/redis";

const router: IRouter = Router();

// ── GET /mobile/home ──────────────────────────────────────────────────────────
router.get("/mobile/home", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;

  // Run all queries in parallel
  const [wallets, profile, prefs, onboarding, unreadCount] = await Promise.all([
    db.select().from(walletsTable).where(eq(walletsTable.userId, userId)),
    db.select().from(userProfilesTable).where(eq(userProfilesTable.userId, userId)).then(r => r[0] ?? null),
    db.select().from(userPreferencesTable).where(eq(userPreferencesTable.userId, userId)).then(r => r[0] ?? null),
    db.select().from(userOnboardingTable).where(eq(userOnboardingTable.userId, userId)).then(r => r[0] ?? null),
    db.select().from(userNotificationsTable)
      .where(eq(userNotificationsTable.userId, userId))
      .then(rows => rows.filter(r => !r.readAt).length),
  ]);

  // Market data from Redis cache (fast)
  let marketData: Record<string, unknown> = {};
  try {
    const redis = await getRedis();
    if (!redis) throw new Error("redis not ready");
    const tickerRaw = await redis.get("tickers:all");
    if (tickerRaw) {
      const tickers = JSON.parse(tickerRaw);
      const top = Array.isArray(tickers) ? tickers.slice(0, 10) : [];
      marketData = { topTickers: top };
    }
  } catch { /* non-critical — Redis may not be warm */ }

  // Onboarding status
  const onboardingComplete = !!onboarding?.completedAt || !!onboarding?.skippedAt;

  res.json({
    wallets,
    profile,
    preferences: prefs,
    unreadNotifications: unreadCount,
    onboarding: { complete: onboardingComplete, currentStep: onboarding?.currentStep ?? "welcome" },
    market: marketData,
  });
});

// ── GET /mobile/market-overview ────────────────────────────────────────────────
router.get("/mobile/market-overview", async (_req, res): Promise<void> => {
  let tickers: unknown[] = [];
  try {
    const redis = await getRedis();
    if (!redis) throw new Error("redis not ready");
    const raw = await redis.get("tickers:all");
    if (raw) tickers = JSON.parse(raw);
  } catch { /* non-critical */ }

  const topCoins = await db.select({
    id: coinsTable.id,
    symbol: coinsTable.symbol,
    name: coinsTable.name,
    logoUrl: coinsTable.logoUrl,
    rank: coinsTable.marketCapRank,
  }).from(coinsTable).orderBy(coinsTable.marketCapRank).limit(20);

  res.json({ topCoins, tickers: Array.isArray(tickers) ? tickers.slice(0, 20) : [] });
});

// ── GET /mobile/quick-balance ──────────────────────────────────────────────────
router.get("/mobile/quick-balance", requireAuth, async (req, res): Promise<void> => {
  const wallets = await db.select().from(walletsTable).where(eq(walletsTable.userId, req.user!.id));
  res.json({ wallets });
});

export default router;
