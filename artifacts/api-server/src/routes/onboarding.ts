/**
 * User onboarding routes (mobile)
 *
 *   GET   /onboarding          — get my onboarding status + steps
 *   PATCH /onboarding/step     — mark a step complete
 *   POST  /onboarding/complete — mark fully complete
 *   POST  /onboarding/skip     — skip onboarding
 *
 * Steps: welcome | verify-email | kyc | fund-account | first-trade | enable-2fa
 */
import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { db, userOnboardingTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

const STEPS = ["welcome", "verify-email", "kyc", "fund-account", "first-trade", "enable-2fa"] as const;
type Step = typeof STEPS[number];

async function getOrCreate(userId: number) {
  const [existing] = await db.select().from(userOnboardingTable).where(eq(userOnboardingTable.userId, userId));
  if (existing) return existing;
  const [created] = await db.insert(userOnboardingTable).values({ userId, completedSteps: [], currentStep: "welcome" }).returning();
  return created;
}

router.get("/onboarding", requireAuth, async (req, res): Promise<void> => {
  const row = await getOrCreate(req.user!.id);
  const completedSteps = (row.completedSteps ?? []) as Step[];
  const remaining = STEPS.filter(s => !completedSteps.includes(s));
  res.json({
    ...row,
    steps: STEPS,
    completedSteps,
    remaining,
    progress: Math.round((completedSteps.length / STEPS.length) * 100),
    isComplete: !!row.completedAt,
    isSkipped: !!row.skippedAt,
  });
});

const StepBody = z.object({
  step: z.enum(STEPS),
});

router.patch("/onboarding/step", requireAuth, async (req, res): Promise<void> => {
  const parsed = StepBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: "Invalid step", steps: STEPS }); return; }
  const userId = req.user!.id;
  const row = await getOrCreate(userId);
  const completedSteps = (row.completedSteps ?? []) as Step[];
  const step = parsed.data.step;
  if (!completedSteps.includes(step)) completedSteps.push(step);
  const nextIdx = STEPS.findIndex(s => !completedSteps.includes(s));
  const currentStep = nextIdx >= 0 ? STEPS[nextIdx] : "done";
  const completedAt = completedSteps.length === STEPS.length ? new Date() : null;
  const [updated] = await db
    .update(userOnboardingTable)
    .set({ completedSteps, currentStep, ...(completedAt ? { completedAt } : {}) })
    .where(eq(userOnboardingTable.userId, userId))
    .returning();
  res.json(updated);
});

router.post("/onboarding/complete", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  await getOrCreate(userId);
  const [updated] = await db
    .update(userOnboardingTable)
    .set({ completedSteps: [...STEPS], currentStep: "done", completedAt: new Date() })
    .where(eq(userOnboardingTable.userId, userId))
    .returning();
  res.json(updated);
});

router.post("/onboarding/skip", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  await getOrCreate(userId);
  const [updated] = await db
    .update(userOnboardingTable)
    .set({ skippedAt: new Date() })
    .where(eq(userOnboardingTable.userId, userId))
    .returning();
  res.json(updated);
});

export default router;
