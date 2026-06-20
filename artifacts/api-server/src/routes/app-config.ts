/**
 * App version & mobile config routes (public + admin)
 *
 * Public:
 *   GET  /app/version         — latest / min version per platform
 *   GET  /app/config          — mobile feature flags & config
 *
 * Admin:
 *   GET  /admin/app-versions                — list all
 *   POST /admin/app-versions                — create new version entry
 *   PATCH /admin/app-versions/:id           — update
 *   DELETE /admin/app-versions/:id          — delete
 */
import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { db, appVersionsTable, settingsTable } from "@workspace/db";
import { requireAuth, requireRole } from "../middlewares/auth";

const router: IRouter = Router();
const adminOnly = requireAuth, adminRole = requireRole("admin", "superadmin");

// ── Public: app version check ────────────────────────────────────────────────
router.get("/app/version", async (req, res): Promise<void> => {
  const platform = String(req.query["platform"] ?? "").toLowerCase() || undefined;
  const where = platform
    ? eq(appVersionsTable.platform, platform)
    : undefined;
  const rows = where
    ? await db.select().from(appVersionsTable).where(where)
    : await db.select().from(appVersionsTable);
  res.json({ versions: rows });
});

// ── Public: mobile app config (feature flags, links) ─────────────────────────
router.get("/app/config", async (_req, res): Promise<void> => {
  // Pull relevant settings from the exchange_settings table
  const keys = [
    "maintenance_mode",
    "spot_trading_enabled",
    "futures_enabled",
    "p2p_enabled",
    "earn_enabled",
    "options_enabled",
    "web3_enabled",
    "copy_trading_enabled",
    "ai_trading_enabled",
    "kyc_required",
    "referral_enabled",
    "min_app_version_android",
    "min_app_version_ios",
    "app_store_url",
    "play_store_url",
    "support_url",
    "telegram_url",
    "twitter_url",
  ];
  const rows = await db
    .select()
    .from(settingsTable)
    .where(
      // fetch all rows, filter in JS to avoid building dynamic OR
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any
    );
  const config: Record<string, string> = {};
  for (const row of rows) {
    if (keys.includes(row.key)) config[row.key] = row.value ?? "";
  }
  res.json({ config });
});

// ── Admin: manage app versions ───────────────────────────────────────────────
router.get("/admin/app-versions", requireAuth, adminRole, async (_req, res): Promise<void> => {
  const rows = await db.select().from(appVersionsTable).orderBy(appVersionsTable.createdAt);
  res.json(rows);
});

router.post("/admin/app-versions", requireAuth, adminRole, async (req, res): Promise<void> => {
  const { platform, latestVersion, minVersion, forceUpdate, changelog, downloadUrl } = req.body ?? {};
  if (!platform || !latestVersion || !minVersion) {
    res.status(400).json({ error: "platform, latestVersion, minVersion required" });
    return;
  }
  const [row] = await db.insert(appVersionsTable).values({
    platform: String(platform),
    latestVersion: String(latestVersion),
    minVersion: String(minVersion),
    forceUpdate: Boolean(forceUpdate),
    changelog: changelog ? String(changelog) : null,
    downloadUrl: downloadUrl ? String(downloadUrl) : null,
  }).returning();
  res.status(201).json(row);
});

router.patch("/admin/app-versions/:id", requireAuth, adminRole, async (req, res): Promise<void> => {
  const id = Number(req.params["id"]);
  const { latestVersion, minVersion, forceUpdate, changelog, downloadUrl } = req.body ?? {};
  const updates: Partial<typeof appVersionsTable.$inferInsert> = {};
  if (latestVersion !== undefined) updates.latestVersion = String(latestVersion);
  if (minVersion !== undefined) updates.minVersion = String(minVersion);
  if (forceUpdate !== undefined) updates.forceUpdate = Boolean(forceUpdate);
  if (changelog !== undefined) updates.changelog = String(changelog);
  if (downloadUrl !== undefined) updates.downloadUrl = String(downloadUrl);
  const [row] = await db.update(appVersionsTable).set(updates).where(eq(appVersionsTable.id, id)).returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json(row);
});

router.delete("/admin/app-versions/:id", requireAuth, adminRole, async (req, res): Promise<void> => {
  const id = Number(req.params["id"]);
  await db.delete(appVersionsTable).where(eq(appVersionsTable.id, id));
  res.json({ ok: true });
});

export default router;
