/**
 * seed-funding-rates.ts
 *
 * Seeds initial funding rate history for active futures pairs.
 * Creates 24 historical entries (last 8 days @ 8h intervals) per pair.
 * Safe to re-run — inserts only if no records exist for that pair.
 *
 * Usage:
 *   DATABASE_URL="..." pnpm --filter @workspace/scripts run seed:funding-rates
 */
import { db, pairsTable, fundingRatesTable } from "@workspace/db";
import { eq, sql } from "drizzle-orm";

// Typical 8-hour funding rates (annualised: rate * 3 * 365)
const BASE_RATES: Record<string, number> = {
  BTC:   0.0001,   // 0.01% per 8h
  ETH:   0.00012,
  BNB:   0.00015,
  SOL:   0.00018,
  XRP:   0.00020,
  DOGE:  0.00025,
  default: 0.0001,
};

function jitter(base: number, pct = 0.3) {
  // ±pct variation around base
  return base * (1 + (Math.random() * 2 - 1) * pct);
}

async function main() {
  console.log("🔄  Seeding funding rates…");

  // Get all futures-enabled pairs
  const pairs = await db.select({
    id: pairsTable.id,
    baseSymbol: sql<string>`base_coin.symbol`,
  }).from(pairsTable)
    .leftJoin(sql`coins base_coin ON base_coin.id = ${pairsTable.baseCoinId}`)
    .where(eq(pairsTable.futuresEnabled, true));

  if (pairs.length === 0) {
    console.warn("  ⚠️  No futures pairs found — seed coins+pairs first.");
    process.exit(0);
  }

  let total = 0;
  for (const pair of pairs) {
    // Check if funding rates already exist
    const [existing] = await db.select({ id: fundingRatesTable.id })
      .from(fundingRatesTable)
      .where(eq(fundingRatesTable.pairId, pair.id))
      .limit(1);

    if (existing) {
      console.log(`  ⏭  Skipping pair ${pair.id} — already has funding rates.`);
      continue;
    }

    const baseRate = BASE_RATES[pair.baseSymbol] ?? BASE_RATES.default;
    const now = Date.now();
    const EIGHT_HOURS_MS = 8 * 60 * 60 * 1000;

    const rows = [];
    for (let i = 24; i >= 0; i--) {
      const fundingTime = new Date(now - i * EIGHT_HOURS_MS);
      rows.push({
        pairId: pair.id,
        rate: String(jitter(baseRate).toFixed(8)),
        intervalHours: 8,
        fundingTime,
        source: "seed",
        settled: i > 0 ? "true" : "false",
        settledAt: i > 0 ? fundingTime : null,
        positionsAffected: Math.floor(Math.random() * 50),
        totalPaid: "0",
      });
    }

    await db.insert(fundingRatesTable).values(rows);
    total += rows.length;
    console.log(`  ✔  Pair ${pair.id} (${pair.baseSymbol}): ${rows.length} funding rate entries.`);
  }

  console.log(`\n✅  Funding rates seed done — ${total} entries inserted.`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
