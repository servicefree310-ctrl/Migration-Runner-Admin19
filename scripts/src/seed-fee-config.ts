/**
 * seed-fee-config.ts
 *
 * Ensures a default fee_config row exists (upsert-safe).
 * Also seeds initial fee_tiers / VIP tiers in exchange_settings if none exist.
 *
 * Default fees:
 *   Spot maker: 0.10%  taker: 0.15%
 *   Futures maker: 0.02%  taker: 0.05%
 *   Withdrawal: 0.10%
 *
 * Usage:
 *   DATABASE_URL="..." pnpm --filter @workspace/scripts run seed:fees
 */
import { db } from "@workspace/db";
import { feeConfigTable } from "@workspace/db";
import { sql } from "drizzle-orm";

// VIP tiers JSON to store in exchange_settings
const VIP_TIERS = [
  { tier: 0, label: "Regular",   makerBps: 10,  takerBps: 15,  volumeThreshold: 0 },
  { tier: 1, label: "VIP 1",     makerBps: 8,   takerBps: 12,  volumeThreshold: 50_000 },
  { tier: 2, label: "VIP 2",     makerBps: 6,   takerBps: 10,  volumeThreshold: 200_000 },
  { tier: 3, label: "VIP 3",     makerBps: 4,   takerBps: 8,   volumeThreshold: 500_000 },
  { tier: 4, label: "VIP 4",     makerBps: 2,   takerBps: 6,   volumeThreshold: 2_000_000 },
  { tier: 5, label: "VIP 5",     makerBps: 0,   takerBps: 4,   volumeThreshold: 5_000_000 },
];

async function main() {
  console.log("🔄  Seeding fee configuration…");

  // Upsert fee_config row — only one row expected
  const [existing] = await db.select({ id: feeConfigTable.id }).from(feeConfigTable).limit(1);

  if (existing) {
    console.log("  ✔  fee_config row already exists — skipping overwrite.");
  } else {
    await db.insert(feeConfigTable).values({
      defaultMakerFee: "0.001",   // 0.10%
      defaultTakerFee: "0.0015",  // 0.15%
      withdrawalFeePercent: "0.001",
    });
    console.log("  ✔  Created default fee_config row.");
  }

  // Store VIP tiers in exchange_settings as JSON
  const tiersJson = JSON.stringify(VIP_TIERS);
  await db.execute(sql`
    INSERT INTO exchange_settings (key, value)
    VALUES ('vip_fee_tiers', ${tiersJson})
    ON CONFLICT (key) DO NOTHING
  `);
  console.log("  ✔  VIP fee tiers seeded in exchange_settings.");

  // Futures fee defaults
  await db.execute(sql`
    INSERT INTO exchange_settings (key, value)
    VALUES ('futures_maker_fee', '0.0002'), ('futures_taker_fee', '0.0005')
    ON CONFLICT (key) DO NOTHING
  `);
  console.log("  ✔  Futures fee defaults seeded.");

  console.log("\n✅  Fee config seed done.");
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
