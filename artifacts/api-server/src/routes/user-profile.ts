/**
 * User profile routes (mobile-first extended profile)
 *
 *   GET   /profile       — get my profile (merged users + user_profiles)
 *   PATCH /profile       — update extended profile fields
 *   PATCH /profile/avatar — update avatar URL
 */
import { Router, type IRouter } from "express";
import { eq } from "drizzle-orm";
import { z } from "zod/v4";
import { db, usersTable, userProfilesTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import { sanitizeUser } from "../lib/auth";

const router: IRouter = Router();

const ProfilePatchBody = z.object({
  name: z.string().trim().max(100).optional(),
  displayName: z.string().trim().max(60).optional(),
  bio: z.string().trim().max(500).optional(),
  dateOfBirth: z.string().trim().max(20).optional(),
  country: z.string().trim().max(60).optional(),
  language: z.string().trim().max(10).optional(),
  timezone: z.string().trim().max(60).optional(),
  socialLinks: z.record(z.string(), z.string()).optional(),
});

// GET /profile
router.get("/profile", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
  const [profile] = await db.select().from(userProfilesTable).where(eq(userProfilesTable.userId, userId));
  res.json({ user: sanitizeUser(user), profile: profile ?? null });
});

// PATCH /profile
router.patch("/profile", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  const parsed = ProfilePatchBody.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", issues: parsed.error.issues }); return;
  }
  const { name, displayName, bio, dateOfBirth, country, language, timezone, socialLinks } = parsed.data;

  // Update users.name if provided
  if (name !== undefined) {
    await db.update(usersTable).set({ name }).where(eq(usersTable.id, userId));
  }

  // Upsert user_profiles
  const profileData = { displayName, bio, dateOfBirth, country, language, timezone, socialLinks };
  const cleanProfile: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(profileData)) {
    if (v !== undefined) cleanProfile[k] = v;
  }
  if (Object.keys(cleanProfile).length > 0) {
    await db
      .insert(userProfilesTable)
      .values({ userId, ...cleanProfile })
      .onConflictDoUpdate({ target: userProfilesTable.userId, set: cleanProfile });
  }

  const [updatedUser] = await db.select().from(usersTable).where(eq(usersTable.id, userId));
  const [profile] = await db.select().from(userProfilesTable).where(eq(userProfilesTable.userId, userId));
  res.json({ user: sanitizeUser(updatedUser), profile: profile ?? null });
});

// PATCH /profile/avatar
router.patch("/profile/avatar", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  const { avatarUrl } = req.body ?? {};
  if (!avatarUrl || typeof avatarUrl !== "string") {
    res.status(400).json({ error: "avatarUrl required" }); return;
  }
  if (!/^https?:\/\//i.test(avatarUrl)) {
    res.status(400).json({ error: "avatarUrl must be a valid URL" }); return;
  }
  await db.update(usersTable).set({ avatarUrl }).where(eq(usersTable.id, userId));
  res.json({ ok: true, avatarUrl });
});

export default router;
