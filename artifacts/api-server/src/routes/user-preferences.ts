/**
 * User preferences routes (mobile-first app settings)
 *
 *   GET   /preferences      — get my preferences (creates default if missing)
 *   PATCH /preferences      — update one or more preferences
 */
import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { db, userPreferencesTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

const PreferencesPatchBody = z.object({
  theme: z.enum(["dark", "light", "system"]).optional(),
  currency: z.string().trim().max(10).optional(),
  language: z.string().trim().max(10).optional(),
  notifSettings: z.record(z.string(), z.unknown()).optional(),
  biometricEnabled: z.boolean().optional(),
  pinEnabled: z.boolean().optional(),
  hideBalances: z.boolean().optional(),
  chartType: z.enum(["candlestick", "line", "area", "bar"]).optional(),
  defaultOrderType: z.enum(["limit", "market", "stop-limit"]).optional(),
  defaultLeverage: z.number().int().min(1).max(200).optional(),
  tradingViewTicker: z.string().trim().max(30).optional(),
});

async function getOrCreate(userId: number) {
  const [existing] = await db.select().from(userPreferencesTable).where(eq(userPreferencesTable.userId, userId));
  if (existing) return existing;
  const [created] = await db.insert(userPreferencesTable).values({ userId }).returning();
  return created;
}

// GET /preferences
router.get("/preferences", requireAuth, async (req, res): Promise<void> => {
  const prefs = await getOrCreate(req.user!.id);
  res.json(prefs);
});

// PATCH /preferences
router.patch("/preferences", requireAuth, async (req, res): Promise<void> => {
  const parsed = PreferencesPatchBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", issues: parsed.error.issues }); return;
  }
  const updates: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v !== undefined) updates[k] = v;
  }
  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "No fields to update" }); return;
  }
  const userId = req.user!.id;
  // Ensure row exists first
  await getOrCreate(userId);
  const [updated] = await db
    .update(userPreferencesTable)
    .set(updates)
    .where(eq(userPreferencesTable.userId, userId))
    .returning();
  res.json(updated);
});

export default router;
