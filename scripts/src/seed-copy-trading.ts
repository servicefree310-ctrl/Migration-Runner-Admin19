/**
 * seed-copy-trading.ts
 *
 * Seeds sample trader profiles for the copy trading feature.
 * All profiles are linked to the AI bot accounts (seed-ai-accounts.ts must run first).
 * Safe to re-run — upserts by userId.
 *
 * Usage:
 *   DATABASE_URL="..." pnpm --filter @workspace/scripts run seed:copy-trading
 */
import { db, traderProfilesTable, usersTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";

const TRADER_SEEDS = [
  {
    email: "karan.verma@aitrader.bot",
    displayName: "Alpha Quant",
    bio: "Systematic momentum strategy on BTC/ETH pairs. 3+ years live track record.",
    performanceFeeBps: 1000,
    pnl30dPct: "18.42",
    pnl90dPct: "47.21",
    pnlAllTimePct: "312.50",
    winRatePct: "67.40",
    totalTrades: 1240,
    riskScore: 35,
    maxDrawdownPct: "12.80",
    tags: ["momentum", "BTC", "ETH", "systematic"],
    isVerified: true,
  },
  {
    email: "deepa.nair@aitrader.bot",
    displayName: "Beta Scalper",
    bio: "High-frequency scalping with tight risk management. Low drawdown, consistent returns.",
    performanceFeeBps: 800,
    pnl30dPct: "9.87",
    pnl90dPct: "28.54",
    pnlAllTimePct: "145.30",
    winRatePct: "72.10",
    totalTrades: 4820,
    riskScore: 25,
    maxDrawdownPct: "6.20",
    tags: ["scalping", "low-risk", "consistent"],
    isVerified: true,
  },
  {
    email: "vikram.singh@aitrader.bot",
    displayName: "Gamma Grid",
    bio: "Grid trading on altcoin pairs. Best in sideways markets. Long-term wealth building.",
    performanceFeeBps: 500,
    pnl30dPct: "5.21",
    pnl90dPct: "16.80",
    pnlAllTimePct: "89.40",
    winRatePct: "58.30",
    totalTrades: 3100,
    riskScore: 45,
    maxDrawdownPct: "18.50",
    tags: ["grid", "altcoins", "passive"],
    isVerified: false,
  },
  {
    email: "sneha.patel@aitrader.bot",
    displayName: "Delta Futures Pro",
    bio: "Futures specialist. Trend following with leveraged positions. High risk/reward.",
    performanceFeeBps: 1500,
    pnl30dPct: "34.60",
    pnl90dPct: "91.30",
    pnlAllTimePct: "580.20",
    winRatePct: "55.80",
    totalTrades: 780,
    riskScore: 70,
    maxDrawdownPct: "28.40",
    tags: ["futures", "trend", "high-yield"],
    isVerified: true,
  },
  {
    email: "ravi.kumar@aitrader.bot",
    displayName: "Epsilon Swing",
    bio: "Swing trader combining on-chain analytics and technical setups. 2-7 day holds.",
    performanceFeeBps: 1200,
    pnl30dPct: "12.33",
    pnl90dPct: "38.90",
    pnlAllTimePct: "210.75",
    winRatePct: "63.50",
    totalTrades: 520,
    riskScore: 50,
    maxDrawdownPct: "15.60",
    tags: ["swing", "on-chain", "multi-day"],
    isVerified: false,
  },
];

async function main() {
  console.log("🔄  Seeding copy trading profiles…");

  const emails = TRADER_SEEDS.map((s) => s.email);
  const users = await db.select({ id: usersTable.id, email: usersTable.email })
    .from(usersTable)
    .where(inArray(usersTable.email, emails));

  if (users.length === 0) {
    console.warn("⚠️  No AI bot users found — run seed:ai-accounts first.");
    return;
  }

  const userMap = new Map(users.map((u) => [u.email, u.id]));
  let upserted = 0;

  for (const seed of TRADER_SEEDS) {
    const userId = userMap.get(seed.email);
    if (!userId) {
      console.warn(`  ⚠️  Skipping ${seed.displayName} — user not found: ${seed.email}`);
      continue;
    }

    const existing = await db.select({ id: traderProfilesTable.id })
      .from(traderProfilesTable)
      .where(eq(traderProfilesTable.userId, userId))
      .limit(1);

    if (existing.length > 0) {
      await db.update(traderProfilesTable).set({
        displayName: seed.displayName,
        bio: seed.bio,
        performanceFeeBps: seed.performanceFeeBps,
        pnl30dPct: seed.pnl30dPct,
        pnl90dPct: seed.pnl90dPct,
        pnlAllTimePct: seed.pnlAllTimePct,
        winRatePct: seed.winRatePct,
        totalTrades: seed.totalTrades,
        riskScore: seed.riskScore,
        maxDrawdownPct: seed.maxDrawdownPct,
        tags: seed.tags,
        isVerified: seed.isVerified,
        isActive: true,
        updatedAt: new Date(),
      }).where(eq(traderProfilesTable.userId, userId));
      console.log(`  ✔  Updated: ${seed.displayName}`);
    } else {
      await db.insert(traderProfilesTable).values({
        userId,
        displayName: seed.displayName,
        bio: seed.bio,
        performanceFeeBps: seed.performanceFeeBps,
        pnl30dPct: seed.pnl30dPct,
        pnl90dPct: seed.pnl90dPct,
        pnlAllTimePct: seed.pnlAllTimePct,
        winRatePct: seed.winRatePct,
        totalTrades: seed.totalTrades,
        riskScore: seed.riskScore,
        maxDrawdownPct: seed.maxDrawdownPct,
        tags: seed.tags,
        isVerified: seed.isVerified,
        isActive: true,
      });
      console.log(`  ✔  Created: ${seed.displayName}`);
    }
    upserted++;
  }

  console.log(`\n✅  Copy trading seed done — ${upserted} traders upserted.`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
