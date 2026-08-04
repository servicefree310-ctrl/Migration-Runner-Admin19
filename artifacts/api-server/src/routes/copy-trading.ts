/**
 * Copy Trading API
 *
 *   GET   /copy/leaderboard            — top traders by 30d PnL
 *   GET   /copy/traders/:id            — trader profile detail
 *   POST  /copy/become-trader          — register caller as a trader
 *   PATCH /copy/me                     — update own trader profile
 *   GET   /copy/me/followers           — who copies caller
 *
 *   GET   /copy/me/following           — who caller is copying
 *   POST  /copy/follow                 — start copying a trader (allocation)
 *   PATCH /copy/relations/:id          — update allocation/ratio
 *   POST  /copy/relations/:id/stop     — stop following
 */
import { Router, type IRouter } from "express";
import { db, traderProfilesTable, copyRelationsTable, usersTable, copyTradeHistoryTable } from "@workspace/db";
import { and, asc, between, desc, eq, gte, lte, sql } from "drizzle-orm";
import { requireAuth, requireRole } from "../middlewares/auth";

const router: IRouter = Router();

// ─── Public leaderboard ─────────────────────────────────────────────────────
router.get("/copy/leaderboard", async (req, res): Promise<void> => {
  const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50)));
  const sort = typeof req.query.sort === "string" ? req.query.sort : "pnl30d";
  const orderCol = sort === "pnl90d" ? traderProfilesTable.pnl90dPct
    : sort === "winrate" ? traderProfilesTable.winRatePct
    : sort === "aum" ? traderProfilesTable.aumUsd
    : sort === "followers" ? traderProfilesTable.followersCount
    : traderProfilesTable.pnl30dPct;
  const rows = await db.select().from(traderProfilesTable)
    .where(eq(traderProfilesTable.isActive, true))
    .orderBy(desc(orderCol))
    .limit(limit);
  res.json({ items: rows });
});

router.get("/copy/traders/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "bad id" }); return; }
  const [row] = await db.select().from(traderProfilesTable).where(eq(traderProfilesTable.id, id));
  if (!row) { res.status(404).json({ error: "not found" }); return; }
  res.json({ trader: row });
});

// ─── Trader (publish self) ──────────────────────────────────────────────────
router.post("/copy/become-trader", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  if ((req.user!.kycLevel ?? 0) < 1) {
    res.status(403).json({ error: "KYC Level 1 required to become a trader" }); return;
  }
  const { displayName, bio, performanceFeeBps, tags } = req.body ?? {};
  if (typeof displayName !== "string" || displayName.trim().length < 3) {
    res.status(400).json({ error: "displayName >= 3 chars" }); return;
  }
  const fee = Number(performanceFeeBps ?? 1000);
  if (!Number.isFinite(fee) || fee < 0 || fee > 5000) { res.status(400).json({ error: "performanceFeeBps 0-5000" }); return; }

  const [existing] = await db.select().from(traderProfilesTable).where(eq(traderProfilesTable.userId, userId));
  if (existing) { res.status(409).json({ error: "already a trader" }); return; }

  const [row] = await db.insert(traderProfilesTable).values({
    userId,
    displayName: displayName.slice(0, 50),
    bio: typeof bio === "string" ? bio.slice(0, 500) : "",
    performanceFeeBps: fee,
    tags: Array.isArray(tags) ? tags.slice(0, 10).map((t) => String(t).slice(0, 30)) : [],
  }).returning();
  res.json({ trader: row });
});

router.patch("/copy/me", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  const updates: Record<string, unknown> = {};
  if (typeof req.body?.displayName === "string") updates.displayName = req.body.displayName.slice(0, 50);
  if (typeof req.body?.bio === "string") updates.bio = req.body.bio.slice(0, 500);
  if (typeof req.body?.isActive === "boolean") updates.isActive = req.body.isActive;
  if (Array.isArray(req.body?.tags)) updates.tags = req.body.tags.slice(0, 10).map((t: unknown) => String(t).slice(0, 30));
  if (req.body?.performanceFeeBps != null) {
    const fee = Number(req.body.performanceFeeBps);
    if (!Number.isFinite(fee) || fee < 0 || fee > 5000) { res.status(400).json({ error: "fee 0-5000" }); return; }
    updates.performanceFeeBps = fee;
  }
  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "nothing to update" }); return; }
  updates.updatedAt = new Date();

  const [row] = await db.update(traderProfilesTable).set(updates).where(eq(traderProfilesTable.userId, userId)).returning();
  if (!row) { res.status(404).json({ error: "not a trader yet" }); return; }
  res.json({ trader: row });
});

router.get("/copy/me/followers", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  const [trader] = await db.select().from(traderProfilesTable).where(eq(traderProfilesTable.userId, userId));
  if (!trader) { res.json({ items: [] }); return; }
  const rows = await db.select().from(copyRelationsTable)
    .where(and(eq(copyRelationsTable.traderId, trader.id), eq(copyRelationsTable.status, "active")))
    .orderBy(desc(copyRelationsTable.startedAt));
  res.json({ items: rows });
});

// ─── Follower ───────────────────────────────────────────────────────────────
router.get("/copy/me/following", requireAuth, async (req, res): Promise<void> => {
  const rows = await db.select({
    relation: copyRelationsTable,
    trader: traderProfilesTable,
  }).from(copyRelationsTable)
    .leftJoin(traderProfilesTable, eq(traderProfilesTable.id, copyRelationsTable.traderId))
    .where(eq(copyRelationsTable.followerId, req.user!.id))
    .orderBy(desc(copyRelationsTable.startedAt));
  res.json({ items: rows });
});

router.post("/copy/follow", requireAuth, async (req, res): Promise<void> => {
  const followerId = req.user!.id;
  if ((req.user!.kycLevel ?? 0) < 1) {
    res.status(403).json({ error: "KYC Level 1 required to follow traders" }); return;
  }
  const { traderId, allocationUsd, copyRatio, maxRiskPerTradePct } = req.body ?? {};
  const tid = Number(traderId);
  if (!Number.isFinite(tid)) { res.status(400).json({ error: "traderId required" }); return; }

  const [trader] = await db.select().from(traderProfilesTable).where(eq(traderProfilesTable.id, tid));
  if (!trader || !trader.isActive) { res.status(404).json({ error: "trader not found / inactive" }); return; }
  if (trader.userId === followerId) { res.status(400).json({ error: "cannot copy yourself" }); return; }

  const alloc = Number(allocationUsd);
  if (!Number.isFinite(alloc) || alloc < 100 || alloc > 1_000_000) { res.status(400).json({ error: "allocationUsd 100-1M" }); return; }
  const ratio = Number(copyRatio ?? 1);
  if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 5) { res.status(400).json({ error: "copyRatio 0-5" }); return; }
  const maxRisk = Number(maxRiskPerTradePct ?? 5);
  if (!Number.isFinite(maxRisk) || maxRisk <= 0 || maxRisk > 50) { res.status(400).json({ error: "maxRisk 0-50%" }); return; }

  // Idempotent: if already following, reactivate + update
  const [existing] = await db.select().from(copyRelationsTable)
    .where(and(eq(copyRelationsTable.followerId, followerId), eq(copyRelationsTable.traderId, tid)));
  if (existing) {
    const [row] = await db.update(copyRelationsTable).set({
      status: "active",
      allocationUsd: String(alloc),
      copyRatio: String(ratio),
      maxRiskPerTradePct: String(maxRisk),
      stoppedAt: null,
    }).where(eq(copyRelationsTable.id, existing.id)).returning();
    res.json({ relation: row });
    return;
  }

  const [row] = await db.insert(copyRelationsTable).values({
    followerId,
    traderId: tid,
    allocationUsd: String(alloc),
    copyRatio: String(ratio),
    maxRiskPerTradePct: String(maxRisk),
  }).returning();
  await db.update(traderProfilesTable).set({
    followersCount: sql`${traderProfilesTable.followersCount} + 1`,
    aumUsd: sql`${traderProfilesTable.aumUsd} + ${String(alloc)}`,
  }).where(eq(traderProfilesTable.id, tid));
  res.json({ relation: row });
});

router.patch("/copy/relations/:id", requireAuth, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "bad id" }); return; }
  const updates: Record<string, unknown> = {};
  if (req.body?.allocationUsd != null) {
    const a = Number(req.body.allocationUsd);
    if (!Number.isFinite(a) || a < 100) { res.status(400).json({ error: "allocationUsd >= 100" }); return; }
    updates.allocationUsd = String(a);
  }
  if (req.body?.copyRatio != null) {
    const r = Number(req.body.copyRatio);
    if (!Number.isFinite(r) || r <= 0 || r > 5) { res.status(400).json({ error: "copyRatio 0-5" }); return; }
    updates.copyRatio = String(r);
  }
  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "nothing to update" }); return; }
  const [row] = await db.update(copyRelationsTable).set(updates)
    .where(and(eq(copyRelationsTable.id, id), eq(copyRelationsTable.followerId, req.user!.id))).returning();
  if (!row) { res.status(404).json({ error: "not found" }); return; }
  res.json({ relation: row });
});

router.post("/copy/relations/:id/stop", requireAuth, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "bad id" }); return; }
  const [rel] = await db.select().from(copyRelationsTable)
    .where(and(eq(copyRelationsTable.id, id), eq(copyRelationsTable.followerId, req.user!.id)));
  if (!rel) { res.status(404).json({ error: "not found" }); return; }
  if (rel.status !== "active") { res.json({ relation: rel }); return; }
  const [row] = await db.update(copyRelationsTable).set({
    status: "stopped",
    stoppedAt: new Date(),
  }).where(eq(copyRelationsTable.id, id)).returning();
  await db.update(traderProfilesTable).set({
    followersCount: sql`GREATEST(0, ${traderProfilesTable.followersCount} - 1)`,
    aumUsd: sql`GREATEST(0, ${traderProfilesTable.aumUsd} - ${rel.allocationUsd})`,
  }).where(eq(traderProfilesTable.id, rel.traderId));
  res.json({ relation: row });
});

// ─── Own trader profile ──────────────────────────────────────────────────────
router.get("/copy/me/profile", requireAuth, async (req, res): Promise<void> => {
  const [row] = await db.select().from(traderProfilesTable)
    .where(eq(traderProfilesTable.userId, req.user!.id));
  res.json({ trader: row ?? null });
});

// ─── Admin: manage trader profiles ──────────────────────────────────────────
const adminOnly = requireRole("admin", "superadmin");

router.get("/admin/copy/traders", adminOnly, async (req, res): Promise<void> => {
  const page  = Math.max(1, Number(req.query.page ?? 1));
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
  const offset = (page - 1) * limit;
  const sort = typeof req.query.sort === "string" ? req.query.sort : "aum";
  const search = typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
  const statusFilter = typeof req.query.status === "string" && req.query.status !== "all" ? req.query.status : null;
  const verifiedFilter = req.query.verified === "true" ? true : req.query.verified === "false" ? false : null;

  const orderCol =
    sort === "pnl30d"     ? desc(traderProfilesTable.pnl30dPct) :
    sort === "pnl90d"     ? desc(traderProfilesTable.pnl90dPct) :
    sort === "winrate"    ? desc(traderProfilesTable.winRatePct) :
    sort === "followers"  ? desc(traderProfilesTable.followersCount) :
    sort === "trades"     ? desc(traderProfilesTable.totalTrades) :
    sort === "drawdown"   ? desc(traderProfilesTable.maxDrawdownPct) :
    sort === "created"    ? desc(traderProfilesTable.createdAt) :
                            desc(traderProfilesTable.aumUsd);

  const conditions = [];
  if (statusFilter) conditions.push(eq(traderProfilesTable.isActive, statusFilter === "active"));
  if (verifiedFilter !== null) conditions.push(eq(traderProfilesTable.isVerified, verifiedFilter));

  const rows = await db.select({
    trader: traderProfilesTable,
    user: { id: usersTable.id, email: usersTable.email, name: usersTable.name },
  }).from(traderProfilesTable)
    .leftJoin(usersTable, eq(usersTable.id, traderProfilesTable.userId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(orderCol)
    .limit(limit + 1)
    .offset(offset);

  const filtered = search
    ? rows.filter((r) =>
        r.trader.displayName.toLowerCase().includes(search) ||
        r.user?.email?.toLowerCase().includes(search) ||
        r.user?.name?.toLowerCase().includes(search)
      )
    : rows;

  const hasMore = filtered.length > limit;
  res.json({ items: filtered.slice(0, limit), hasMore, page, limit });
});

// GET /admin/copy/traders/:id — trader detail with follower count + recent relations
router.get("/admin/copy/traders/:id", adminOnly, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "bad id" }); return; }
  const [row] = await db.select({
    trader: traderProfilesTable,
    user: { id: usersTable.id, email: usersTable.email, name: usersTable.name },
  }).from(traderProfilesTable)
    .leftJoin(usersTable, eq(usersTable.id, traderProfilesTable.userId))
    .where(eq(traderProfilesTable.id, id));
  if (!row) { res.status(404).json({ error: "not found" }); return; }

  // Followers summary
  const [followerStats] = await db.select({
    active:  sql<number>`count(*) filter (where ${copyRelationsTable.status} = 'active')::int`,
    stopped: sql<number>`count(*) filter (where ${copyRelationsTable.status} = 'stopped')::int`,
    totalPnl: sql<string>`coalesce(sum(${copyRelationsTable.totalPnlUsd}), 0)::text`,
    totalAlloc: sql<string>`coalesce(sum(${copyRelationsTable.allocationUsd}), 0)::text`,
  }).from(copyRelationsTable).where(eq(copyRelationsTable.traderId, id));

  res.json({ trader: row.trader, user: row.user, followerStats });
});

// GET /admin/copy/traders/:id/followers — detailed followers list
router.get("/admin/copy/traders/:id/followers", adminOnly, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "bad id" }); return; }
  const limit = Math.min(200, Number(req.query.limit ?? 50));

  const rows = await db.select({
    relation: copyRelationsTable,
    user: { id: usersTable.id, email: usersTable.email, name: usersTable.name },
  }).from(copyRelationsTable)
    .leftJoin(usersTable, eq(usersTable.id, copyRelationsTable.followerId))
    .where(eq(copyRelationsTable.traderId, id))
    .orderBy(desc(copyRelationsTable.startedAt))
    .limit(limit);

  res.json({ items: rows });
});

router.patch("/admin/copy/traders/:id", adminOnly, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "bad id" }); return; }
  const updates: Record<string, unknown> = {};
  if (typeof req.body?.isVerified === "boolean") updates.isVerified = req.body.isVerified;
  if (typeof req.body?.isActive === "boolean")   updates.isActive   = req.body.isActive;
  if (req.body?.performanceFeeBps != null) {
    const fee = Number(req.body.performanceFeeBps);
    if (!Number.isFinite(fee) || fee < 0 || fee > 5000) { res.status(400).json({ error: "performanceFeeBps 0-5000" }); return; }
    updates.performanceFeeBps = fee;
  }
  if (req.body?.riskScore != null) {
    const rs = Number(req.body.riskScore);
    if (!Number.isFinite(rs) || rs < 0 || rs > 100) { res.status(400).json({ error: "riskScore 0-100" }); return; }
    updates.riskScore = rs;
  }
  if (typeof req.body?.bio === "string") updates.bio = req.body.bio.slice(0, 500);
  if (Array.isArray(req.body?.tags)) updates.tags = req.body.tags.slice(0, 10).map((t: unknown) => String(t).slice(0, 30));
  if (Object.keys(updates).length === 0) { res.status(400).json({ error: "nothing to update" }); return; }
  updates.updatedAt = new Date();
  const [row] = await db.update(traderProfilesTable).set(updates)
    .where(eq(traderProfilesTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "not found" }); return; }
  res.json({ trader: row });
});

// DELETE /admin/copy/traders/:id — permanently remove trader profile
router.delete("/admin/copy/traders/:id", adminOnly, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "bad id" }); return; }
  // Stop all active relations first
  await db.update(copyRelationsTable).set({ status: "stopped", stoppedAt: new Date() })
    .where(and(eq(copyRelationsTable.traderId, id), eq(copyRelationsTable.status, "active")));
  const [deleted] = await db.delete(traderProfilesTable)
    .where(eq(traderProfilesTable.id, id)).returning({ id: traderProfilesTable.id });
  if (!deleted) { res.status(404).json({ error: "not found" }); return; }
  res.json({ ok: true, id: deleted.id });
});

// GET /admin/copy/relations — all relations with filters
router.get("/admin/copy/relations", adminOnly, async (req, res): Promise<void> => {
  const status = typeof req.query.status === "string" ? req.query.status : null;
  const traderId = req.query.traderId ? Number(req.query.traderId) : null;
  const limit = Math.min(200, Number(req.query.limit ?? 50));
  const page  = Math.max(1, Number(req.query.page ?? 1));
  const offset = (page - 1) * limit;

  const conds = [];
  if (status) conds.push(sql`${copyRelationsTable.status} = ${status}`);
  if (traderId) conds.push(eq(copyRelationsTable.traderId, traderId));

  const rows = await db.select({
    relation: copyRelationsTable,
    follower: { id: usersTable.id, email: usersTable.email, name: usersTable.name },
    traderName: traderProfilesTable.displayName,
  }).from(copyRelationsTable)
    .leftJoin(usersTable, eq(usersTable.id, copyRelationsTable.followerId))
    .leftJoin(traderProfilesTable, eq(traderProfilesTable.id, copyRelationsTable.traderId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(copyRelationsTable.startedAt))
    .limit(limit + 1)
    .offset(offset);

  const hasMore = rows.length > limit;
  res.json({ items: rows.slice(0, limit), hasMore, page });
});

// POST /admin/copy/relations/:id/force-stop — admin force-stop a copy relation
router.post("/admin/copy/relations/:id/force-stop", adminOnly, async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "bad id" }); return; }
  const [rel] = await db.select().from(copyRelationsTable).where(eq(copyRelationsTable.id, id));
  if (!rel) { res.status(404).json({ error: "not found" }); return; }
  if (rel.status !== "active") { res.json({ relation: rel, message: "already stopped" }); return; }
  const [row] = await db.update(copyRelationsTable)
    .set({ status: "stopped", stoppedAt: new Date() })
    .where(eq(copyRelationsTable.id, id)).returning();
  // Decrement trader follower count
  await db.update(traderProfilesTable).set({
    followersCount: sql`GREATEST(0, ${traderProfilesTable.followersCount} - 1)`,
    aumUsd: sql`GREATEST(0, ${traderProfilesTable.aumUsd} - ${rel.allocationUsd})`,
  }).where(eq(traderProfilesTable.id, rel.traderId));
  res.json({ relation: row });
});

// GET /admin/copy/history — per-trade history with filters
router.get("/admin/copy/history", adminOnly, async (req, res): Promise<void> => {
  const page       = Math.max(1, Number(req.query.page ?? 1));
  const limit      = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
  const offset     = (page - 1) * limit;
  const traderId   = req.query.traderId ? Number(req.query.traderId) : null;
  const pair       = typeof req.query.pair === "string" && req.query.pair ? req.query.pair.toUpperCase() : null;
  const side       = typeof req.query.side === "string" && req.query.side !== "all" ? req.query.side : null;
  const outcome    = typeof req.query.outcome === "string" && req.query.outcome !== "all" ? req.query.outcome : null;
  const tradeType  = typeof req.query.tradeType === "string" && req.query.tradeType !== "all" ? req.query.tradeType : null;
  const dateFrom   = req.query.dateFrom ? new Date(String(req.query.dateFrom)) : null;
  const dateTo     = req.query.dateTo   ? new Date(String(req.query.dateTo))   : null;
  const sortDir    = req.query.sort === "asc" ? "asc" : "desc";

  const conds: ReturnType<typeof eq>[] = [];
  if (traderId)  conds.push(eq(copyTradeHistoryTable.traderId, traderId));
  if (pair)      conds.push(sql`${copyTradeHistoryTable.pair} = ${pair}`);
  if (side)      conds.push(sql`${copyTradeHistoryTable.side} = ${side}`);
  if (outcome)   conds.push(sql`${copyTradeHistoryTable.outcome} = ${outcome}`);
  if (tradeType) conds.push(sql`${copyTradeHistoryTable.tradeType} = ${tradeType}`);
  if (dateFrom)  conds.push(gte(copyTradeHistoryTable.closedAt, dateFrom));
  if (dateTo)    conds.push(lte(copyTradeHistoryTable.closedAt, dateTo));

  const where = conds.length ? and(...conds) : undefined;
  const orderBy = sortDir === "asc"
    ? asc(copyTradeHistoryTable.closedAt)
    : desc(copyTradeHistoryTable.closedAt);

  const rows = await db.select({
    history: copyTradeHistoryTable,
    traderName: traderProfilesTable.displayName,
  }).from(copyTradeHistoryTable)
    .leftJoin(traderProfilesTable, eq(traderProfilesTable.id, copyTradeHistoryTable.traderId))
    .where(where)
    .orderBy(orderBy)
    .limit(limit + 1)
    .offset(offset);

  // Aggregate summary for current filters
  const [summary] = await db.select({
    totalTrades: sql<number>`count(*)::int`,
    wins:        sql<number>`count(*) filter (where ${copyTradeHistoryTable.outcome} = 'win')::int`,
    losses:      sql<number>`count(*) filter (where ${copyTradeHistoryTable.outcome} = 'loss')::int`,
    totalPnl:    sql<string>`coalesce(sum(${copyTradeHistoryTable.pnlUsd}), 0)::text`,
    totalFees:   sql<string>`coalesce(sum(${copyTradeHistoryTable.feeUsd}), 0)::text`,
    avgPnlPct:   sql<string>`coalesce(avg(${copyTradeHistoryTable.pnlPct}), 0)::text`,
  }).from(copyTradeHistoryTable).where(where);

  const hasMore = rows.length > limit;
  res.json({ items: rows.slice(0, limit), hasMore, page, summary });
});

// GET /admin/copy/history/chart — daily PnL timeseries for charting
router.get("/admin/copy/history/chart", adminOnly, async (req, res): Promise<void> => {
  const traderId = req.query.traderId ? Number(req.query.traderId) : null;
  const days     = Math.min(730, Math.max(7, Number(req.query.days ?? 365)));
  const since    = new Date(Date.now() - days * 86400000);

  const conds = [gte(copyTradeHistoryTable.closedAt, since)];
  if (traderId) conds.push(eq(copyTradeHistoryTable.traderId, traderId));

  const rows = await db.select({
    day:        sql<string>`date_trunc('day', ${copyTradeHistoryTable.closedAt})::text`,
    traderName: traderProfilesTable.displayName,
    pnl:        sql<string>`sum(${copyTradeHistoryTable.pnlUsd})::text`,
    trades:     sql<number>`count(*)::int`,
    wins:       sql<number>`count(*) filter (where ${copyTradeHistoryTable.outcome} = 'win')::int`,
  }).from(copyTradeHistoryTable)
    .leftJoin(traderProfilesTable, eq(traderProfilesTable.id, copyTradeHistoryTable.traderId))
    .where(and(...conds))
    .groupBy(sql`date_trunc('day', ${copyTradeHistoryTable.closedAt})`, traderProfilesTable.displayName)
    .orderBy(asc(sql`date_trunc('day', ${copyTradeHistoryTable.closedAt})`));

  res.json({ items: rows });
});

// GET /admin/copy/settings — global copy trading platform limits
router.get("/admin/copy/settings", adminOnly, async (req, res): Promise<void> => {
  // These are stored as exchange_settings keys; fall back to hardcoded defaults
  res.json({
    minAllocationUsd: 100,
    maxAllocationUsd: 1_000_000,
    maxCopyRatio: 5,
    maxRiskPerTradePct: 50,
    maxPerformanceFeeBps: 5000,
  });
});

// PATCH /admin/copy/settings — update global platform limits (validated, stored in memory for now)
const _copySettings = {
  minAllocationUsd: 100,
  maxAllocationUsd: 1_000_000,
  maxCopyRatio: 5,
  maxRiskPerTradePct: 50,
  maxPerformanceFeeBps: 5000,
};
router.patch("/admin/copy/settings", adminOnly, async (req, res): Promise<void> => {
  const body = req.body ?? {};
  if (body.minAllocationUsd != null) {
    const v = Number(body.minAllocationUsd);
    if (!Number.isFinite(v) || v < 1) { res.status(400).json({ error: "minAllocationUsd >= 1" }); return; }
    _copySettings.minAllocationUsd = v;
  }
  if (body.maxAllocationUsd != null) {
    const v = Number(body.maxAllocationUsd);
    if (!Number.isFinite(v) || v < _copySettings.minAllocationUsd) { res.status(400).json({ error: "maxAllocationUsd >= minAllocationUsd" }); return; }
    _copySettings.maxAllocationUsd = v;
  }
  if (body.maxCopyRatio != null) {
    const v = Number(body.maxCopyRatio);
    if (!Number.isFinite(v) || v <= 0 || v > 20) { res.status(400).json({ error: "maxCopyRatio 0-20" }); return; }
    _copySettings.maxCopyRatio = v;
  }
  if (body.maxRiskPerTradePct != null) {
    const v = Number(body.maxRiskPerTradePct);
    if (!Number.isFinite(v) || v <= 0 || v > 100) { res.status(400).json({ error: "maxRiskPerTradePct 0-100" }); return; }
    _copySettings.maxRiskPerTradePct = v;
  }
  if (body.maxPerformanceFeeBps != null) {
    const v = Number(body.maxPerformanceFeeBps);
    if (!Number.isFinite(v) || v < 0 || v > 10000) { res.status(400).json({ error: "maxPerformanceFeeBps 0-10000" }); return; }
    _copySettings.maxPerformanceFeeBps = v;
  }
  res.json({ ..._copySettings });
});

// GET /admin/copy/stats — aggregate stats dashboard
router.get("/admin/copy/stats", adminOnly, async (req, res): Promise<void> => {
  const [stats] = await db.select({
    totalTraders: sql<number>`count(*)::int`,
    activeTraders: sql<number>`count(*) filter (where ${traderProfilesTable.isActive})::int`,
    verifiedTraders: sql<number>`count(*) filter (where ${traderProfilesTable.isVerified})::int`,
    totalFollowers: sql<number>`coalesce(sum(${traderProfilesTable.followersCount}), 0)::int`,
    totalAum: sql<string>`coalesce(sum(${traderProfilesTable.aumUsd}), 0)::text`,
    totalPnlUsd: sql<string>`coalesce(sum(${traderProfilesTable.totalPnlUsd}), 0)::text`,
    avgWinRate: sql<string>`coalesce(avg(${traderProfilesTable.winRatePct}), 0)::text`,
    avgPnl30d: sql<string>`coalesce(avg(${traderProfilesTable.pnl30dPct}), 0)::text`,
  }).from(traderProfilesTable);

  const [relStats] = await db.select({
    activeRelations: sql<number>`count(*) filter (where ${copyRelationsTable.status} = 'active')::int`,
    stoppedRelations: sql<number>`count(*) filter (where ${copyRelationsTable.status} = 'stopped')::int`,
    totalRelations: sql<number>`count(*)::int`,
    totalCopiedPnl: sql<string>`coalesce(sum(${copyRelationsTable.totalPnlUsd}), 0)::text`,
    totalAlloc: sql<string>`coalesce(sum(case when ${copyRelationsTable.status} = 'active' then ${copyRelationsTable.allocationUsd} else 0 end), 0)::text`,
  }).from(copyRelationsTable);

  // Top performers (top 5 by 30d PnL) — returned as TraderRow { trader, user }
  const topPerformersRaw = await db.select({
    trader: traderProfilesTable,
    user: {
      id: usersTable.id,
      email: usersTable.email,
      name: usersTable.name,
    },
  }).from(traderProfilesTable)
    .leftJoin(usersTable, eq(traderProfilesTable.userId, usersTable.id))
    .where(eq(traderProfilesTable.isActive, true))
    .orderBy(desc(traderProfilesTable.pnl30dPct))
    .limit(5);

  const topPerformers = topPerformersRaw.map(r => ({
    trader: r.trader,
    user: r.user ?? null,
  }));

  res.json({ ...stats, ...relStats, topPerformers });
});

export default router;
