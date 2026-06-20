/**
 * Device & biometric auth routes (mobile)
 *
 *   GET    /devices              — list my registered devices
 *   POST   /devices              — register a new device
 *   PATCH  /devices/:deviceId    — update device (push token, name)
 *   DELETE /devices/:deviceId    — remove/deregister device
 *
 *   POST   /auth/biometric/register   — store biometric public-key hash
 *   POST   /auth/biometric/verify     — verify biometric (returns session)
 *   DELETE /auth/biometric            — remove biometric from device
 *
 *   POST   /auth/pin/set     — set or change PIN for device
 *   POST   /auth/pin/verify  — verify PIN (returns session)
 *   DELETE /auth/pin         — remove PIN from device
 */
import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { z } from "zod/v4";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { db, deviceSessionsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import { createSession, SESSION_COOKIE } from "../lib/auth";

const router: IRouter = Router();

// ── Devices ──────────────────────────────────────────────────────────────────
router.get("/devices", requireAuth, async (req, res): Promise<void> => {
  const rows = await db
    .select({
      id: deviceSessionsTable.id,
      deviceId: deviceSessionsTable.deviceId,
      platform: deviceSessionsTable.platform,
      deviceName: deviceSessionsTable.deviceName,
      deviceModel: deviceSessionsTable.deviceModel,
      osVersion: deviceSessionsTable.osVersion,
      appVersion: deviceSessionsTable.appVersion,
      trusted: deviceSessionsTable.trusted,
      hasBiometric: deviceSessionsTable.biometricKeyHash,
      hasPin: deviceSessionsTable.pinHash,
      lastActiveAt: deviceSessionsTable.lastActiveAt,
      createdAt: deviceSessionsTable.createdAt,
    })
    .from(deviceSessionsTable)
    .where(eq(deviceSessionsTable.userId, req.user!.id));

  res.json(rows.map(r => ({
    ...r,
    hasBiometric: !!r.hasBiometric,
    hasPin: !!r.hasPin,
  })));
});

const RegisterDeviceBody = z.object({
  deviceId: z.string().min(8).max(128),
  platform: z.enum(["android", "ios", "web"]),
  deviceName: z.string().trim().max(100).optional(),
  deviceModel: z.string().trim().max(100).optional(),
  osVersion: z.string().trim().max(50).optional(),
  appVersion: z.string().trim().max(30).optional(),
  pushToken: z.string().max(300).optional(),
});

router.post("/devices", requireAuth, async (req, res): Promise<void> => {
  const parsed = RegisterDeviceBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: "Invalid body", issues: parsed.error.issues }); return; }
  const userId = req.user!.id;
  const { deviceId, platform, deviceName, deviceModel, osVersion, appVersion, pushToken } = parsed.data;

  const [row] = await db
    .insert(deviceSessionsTable)
    .values({ userId, deviceId, platform, deviceName, deviceModel, osVersion, appVersion, pushToken })
    .onConflictDoUpdate({
      target: [deviceSessionsTable.userId, deviceSessionsTable.deviceId],
      set: { platform, deviceName, deviceModel, osVersion, appVersion, pushToken, lastActiveAt: new Date() },
    })
    .returning();
  res.status(201).json({ ...row, hasBiometric: !!row.biometricKeyHash, hasPin: !!row.pinHash });
});

router.patch("/devices/:deviceId", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  const { deviceId } = req.params;
  const { pushToken, deviceName, appVersion, trusted } = req.body ?? {};
  const updates: Record<string, unknown> = { lastActiveAt: new Date() };
  if (pushToken !== undefined) updates["pushToken"] = String(pushToken);
  if (deviceName !== undefined) updates["deviceName"] = String(deviceName);
  if (appVersion !== undefined) updates["appVersion"] = String(appVersion);
  if (typeof trusted === "boolean") updates["trusted"] = trusted;

  const [row] = await db
    .update(deviceSessionsTable)
    .set(updates)
    .where(and(eq(deviceSessionsTable.userId, userId), eq(deviceSessionsTable.deviceId, String(deviceId))))
    .returning();
  if (!row) { res.status(404).json({ error: "Device not found" }); return; }
  res.json({ ...row, hasBiometric: !!row.biometricKeyHash, hasPin: !!row.pinHash });
});

router.delete("/devices/:deviceId", requireAuth, async (req, res): Promise<void> => {
  const userId = req.user!.id;
  await db
    .delete(deviceSessionsTable)
    .where(and(eq(deviceSessionsTable.userId, userId), eq(deviceSessionsTable.deviceId, String(req.params["deviceId"]))));
  res.json({ ok: true });
});

// ── Biometric ─────────────────────────────────────────────────────────────────
router.post("/auth/biometric/register", requireAuth, async (req, res): Promise<void> => {
  const { deviceId, publicKeyHash } = req.body ?? {};
  if (!deviceId || !publicKeyHash) {
    res.status(400).json({ error: "deviceId and publicKeyHash required" }); return;
  }
  const userId = req.user!.id;
  // Store HMAC of the public key so we never store raw biometric material
  const hmac = crypto.createHmac("sha256", process.env["SESSION_SECRET"] ?? "secret")
    .update(String(publicKeyHash)).digest("hex");

  const [row] = await db
    .update(deviceSessionsTable)
    .set({ biometricKeyHash: hmac })
    .where(and(eq(deviceSessionsTable.userId, userId), eq(deviceSessionsTable.deviceId, String(deviceId))))
    .returning();
  if (!row) { res.status(404).json({ error: "Device not registered. Call POST /devices first." }); return; }
  res.json({ ok: true, biometricEnabled: true });
});

router.post("/auth/biometric/verify", async (req, res): Promise<void> => {
  const { deviceId, publicKeyHash } = req.body ?? {};
  if (!deviceId || !publicKeyHash) {
    res.status(400).json({ error: "deviceId and publicKeyHash required" }); return;
  }
  const hmac = crypto.createHmac("sha256", process.env["SESSION_SECRET"] ?? "secret")
    .update(String(publicKeyHash)).digest("hex");

  const [device] = await db
    .select()
    .from(deviceSessionsTable)
    .where(eq(deviceSessionsTable.deviceId, String(deviceId)));

  if (!device || !device.biometricKeyHash || device.biometricKeyHash !== hmac) {
    res.status(401).json({ error: "Biometric verification failed" }); return;
  }

  // Update last active
  await db.update(deviceSessionsTable).set({ lastActiveAt: new Date() }).where(eq(deviceSessionsTable.id, device.id));

  const ip = req.ip ?? "";
  const ua = req.headers["user-agent"] ?? "";
  const token = await createSession(device.userId, ip, ua);
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, secure, sameSite: secure ? "none" : "lax", maxAge: 30 * 24 * 60 * 60 * 1000,
  });
  res.json({ ok: true, userId: device.userId });
});

router.delete("/auth/biometric", requireAuth, async (req, res): Promise<void> => {
  const { deviceId } = req.body ?? {};
  if (!deviceId) { res.status(400).json({ error: "deviceId required" }); return; }
  await db
    .update(deviceSessionsTable)
    .set({ biometricKeyHash: null })
    .where(and(eq(deviceSessionsTable.userId, req.user!.id), eq(deviceSessionsTable.deviceId, String(deviceId))));
  res.json({ ok: true });
});

// ── PIN ───────────────────────────────────────────────────────────────────────
router.post("/auth/pin/set", requireAuth, async (req, res): Promise<void> => {
  const { deviceId, pin } = req.body ?? {};
  if (!deviceId || !pin) { res.status(400).json({ error: "deviceId and pin required" }); return; }
  if (!/^\d{4,6}$/.test(String(pin))) { res.status(400).json({ error: "PIN must be 4–6 digits" }); return; }
  const pinHash = await bcrypt.hash(String(pin), 10);
  const [row] = await db
    .update(deviceSessionsTable)
    .set({ pinHash })
    .where(and(eq(deviceSessionsTable.userId, req.user!.id), eq(deviceSessionsTable.deviceId, String(deviceId))))
    .returning();
  if (!row) { res.status(404).json({ error: "Device not found" }); return; }
  res.json({ ok: true, pinEnabled: true });
});

router.post("/auth/pin/verify", async (req, res): Promise<void> => {
  const { deviceId, pin } = req.body ?? {};
  if (!deviceId || !pin) { res.status(400).json({ error: "deviceId and pin required" }); return; }

  const [device] = await db
    .select()
    .from(deviceSessionsTable)
    .where(eq(deviceSessionsTable.deviceId, String(deviceId)));

  if (!device || !device.pinHash) {
    res.status(401).json({ error: "PIN not set for this device" }); return;
  }
  const ok = await bcrypt.compare(String(pin), device.pinHash);
  if (!ok) { res.status(401).json({ error: "Incorrect PIN" }); return; }

  await db.update(deviceSessionsTable).set({ lastActiveAt: new Date() }).where(eq(deviceSessionsTable.id, device.id));
  const ip = req.ip ?? "";
  const ua = req.headers["user-agent"] ?? "";
  const token = await createSession(device.userId, ip, ua);
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true, secure, sameSite: secure ? "none" : "lax", maxAge: 30 * 24 * 60 * 60 * 1000,
  });
  res.json({ ok: true, userId: device.userId });
});

router.delete("/auth/pin", requireAuth, async (req, res): Promise<void> => {
  const { deviceId } = req.body ?? {};
  if (!deviceId) { res.status(400).json({ error: "deviceId required" }); return; }
  await db
    .update(deviceSessionsTable)
    .set({ pinHash: null })
    .where(and(eq(deviceSessionsTable.userId, req.user!.id), eq(deviceSessionsTable.deviceId, String(deviceId))));
  res.json({ ok: true });
});

export default router;
