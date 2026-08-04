/**
 * seed-copy-trading-history.ts
 *
 * Seeds 2 years of realistic per-trade history for all trader profiles.
 * Each trader gets trades matching their style (win-rate, risk, pair preferences).
 *
 * Safe to re-run — clears existing history before inserting.
 *
 * Usage:
 *   DATABASE_URL="..." pnpm --filter @workspace/scripts run seed:copy-history
 */
import { db, traderProfilesTable, copyTradeHistoryTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";

// ── Trader style templates ──────────────────────────────────────────────────
const TRADER_STYLES: Record<string, {
  pairs: string[];
  tradeType: "spot" | "futures";
  leverage: number;
  avgHoldHours: number;
  winRate: number;
  avgWinPct: number;
  avgLossPct: number;
  tradesPerMonth: number;
  riskScore: number;
}> = {
  "Alpha Quant": {
    pairs: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"],
    tradeType: "spot", leverage: 1,
    avgHoldHours: 18, winRate: 0.674,
    avgWinPct: 2.8, avgLossPct: -1.4,
    tradesPerMonth: 52, riskScore: 35,
  },
  "Beta Scalper": {
    pairs: ["BTCUSDT", "ETHUSDT", "XRPUSDT", "ADAUSDT", "DOGEUSDT"],
    tradeType: "spot", leverage: 1,
    avgHoldHours: 0.5, winRate: 0.721,
    avgWinPct: 0.8, avgLossPct: -0.45,
    tradesPerMonth: 201, riskScore: 25,
  },
  "Gamma Grid": {
    pairs: ["ADAUSDT", "MATICUSDT", "DOTUSDT", "LINKUSDT", "XRPUSDT"],
    tradeType: "spot", leverage: 1,
    avgHoldHours: 48, winRate: 0.583,
    avgWinPct: 1.8, avgLossPct: -1.2,
    tradesPerMonth: 129, riskScore: 45,
  },
  "Delta Futures Pro": {
    pairs: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "AVAXUSDT", "BNBUSDT"],
    tradeType: "futures", leverage: 5,
    avgHoldHours: 8, winRate: 0.558,
    avgWinPct: 12.0, avgLossPct: -8.5,
    tradesPerMonth: 33, riskScore: 70,
  },
  "Epsilon Swing": {
    pairs: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "ATOMUSDT", "NEARUSDT"],
    tradeType: "spot", leverage: 1,
    avgHoldHours: 96, winRate: 0.635,
    avgWinPct: 4.2, avgLossPct: -2.8,
    tradesPerMonth: 22, riskScore: 50,
  },
};

// ── Base prices (approx 2 years ago, early 2024) ───────────────────────────
const BASE_PRICES: Record<string, number> = {
  BTCUSDT:  42000, ETHUSDT:  2200, SOLUSDT:   80,
  BNBUSDT:   280,  XRPUSDT:  0.48, ADAUSDT:   0.40,
  DOGEUSDT:  0.08, MATICUSDT:0.72, DOTUSDT:   6.5,
  LINKUSDT: 13.0,  AVAXUSDT: 28.0, ATOMUSDT:  9.0,
  NEARUSDT:  2.4,
};

function rand(min: number, max: number) {
  return min + Math.random() * (max - min);
}

function randInt(min: number, max: number) {
  return Math.floor(rand(min, max + 1));
}

function pickFrom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

// Simulate a slowly drifting price over 2 years
function priceAtTime(base: number, tMs: number, startMs: number): number {
  const days = (tMs - startMs) / 86400000;
  // gentle upward drift + noise
  const drift = 1 + days * 0.001;
  const noise = 1 + (Math.random() - 0.48) * 0.06;
  return base * drift * noise;
}

interface TradeRecord {
  traderId: number;
  pair: string;
  side: "buy" | "sell";
  tradeType: "spot" | "futures";
  leverage: string;
  entryPrice: string;
  exitPrice: string;
  qty: string;
  pnlUsd: string;
  pnlPct: string;
  feeUsd: string;
  outcome: "win" | "loss";
  openedAt: Date;
  closedAt: Date;
}

function generateTradesForTrader(
  traderId: number,
  displayName: string,
  startMs: number,
  endMs: number,
): TradeRecord[] {
  const style = TRADER_STYLES[displayName];
  if (!style) return [];

  const records: TradeRecord[] = [];
  const totalMonths = (endMs - startMs) / (30 * 86400000);
  const totalTrades = Math.round(style.tradesPerMonth * totalMonths);

  // Distribute trades evenly over the 2-year window with jitter
  const interval = (endMs - startMs) / totalTrades;

  let cursor = startMs;
  for (let i = 0; i < totalTrades; i++) {
    // Jitter ±40% of interval
    const openMs = cursor + rand(-interval * 0.4, interval * 0.4);
    const holdMs = rand(
      style.avgHoldHours * 0.3 * 3600000,
      style.avgHoldHours * 1.7 * 3600000,
    );
    const closeMs = Math.min(openMs + holdMs, endMs - 1000);
    cursor += interval;

    const pair   = pickFrom(style.pairs);
    const base   = BASE_PRICES[pair] ?? 1;
    const ePrice = priceAtTime(base, openMs, startMs);
    const side: "buy" | "sell" = Math.random() < 0.55 ? "buy" : "sell";

    const isWin = Math.random() < style.winRate;
    const pnlPct = isWin
      ? rand(style.avgWinPct * 0.4, style.avgWinPct * 1.8)
      : rand(style.avgLossPct * 1.6, style.avgLossPct * 0.4);

    const notionalUsd = rand(500, 8000);
    const qty = notionalUsd / ePrice;

    // exit price from pnlPct
    const dirMult = side === "buy" ? 1 : -1;
    const rawPnlPct = pnlPct / style.leverage;
    const xPrice = ePrice * (1 + dirMult * rawPnlPct / 100);

    const rawPnlUsd = notionalUsd * (pnlPct / 100);
    const feeUsd    = notionalUsd * 0.001 * (style.tradeType === "futures" ? 2 : 1);
    const netPnlUsd = rawPnlUsd - feeUsd;

    records.push({
      traderId,
      pair,
      side,
      tradeType: style.tradeType,
      leverage: String(style.leverage),
      entryPrice: ePrice.toFixed(8),
      exitPrice: Math.max(0.000001, xPrice).toFixed(8),
      qty: qty.toFixed(8),
      pnlUsd: netPnlUsd.toFixed(8),
      pnlPct: pnlPct.toFixed(4),
      feeUsd: feeUsd.toFixed(8),
      outcome: isWin ? "win" : "loss",
      openedAt: new Date(openMs),
      closedAt: new Date(closeMs),
    });
  }

  return records;
}

async function main() {
  console.log("🔄  Seeding copy trading history (2 years)…");

  const traders = await db.select({
    id: traderProfilesTable.id,
    displayName: traderProfilesTable.displayName,
  }).from(traderProfilesTable);

  if (traders.length === 0) {
    console.warn("⚠️  No trader profiles found — run seed:copy-trading first.");
    process.exit(0);
  }

  const now    = Date.now();
  const twoYearsAgo = now - 2 * 365 * 24 * 3600 * 1000;

  // Clear existing history
  console.log("   🗑  Clearing existing copy trade history…");
  await db.delete(copyTradeHistoryTable);

  let total = 0;
  for (const trader of traders) {
    console.log(`   ↪  Generating trades for ${trader.displayName}…`);
    const trades = generateTradesForTrader(trader.id, trader.displayName, twoYearsAgo, now);

    // Batch insert in chunks of 500
    const CHUNK = 500;
    for (let i = 0; i < trades.length; i += CHUNK) {
      await db.insert(copyTradeHistoryTable).values(trades.slice(i, i + CHUNK));
    }
    total += trades.length;
    console.log(`   ✔  ${trader.displayName}: ${trades.length} trades inserted`);
  }

  console.log(`\n✅  Copy trading history seed done — ${total} total trades across ${traders.length} traders.`);
  process.exit(0);
}

main().catch((e) => { console.error(e); process.exit(1); });
