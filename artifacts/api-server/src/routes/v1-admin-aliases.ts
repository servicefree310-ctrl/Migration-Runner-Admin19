/**
 * v1-admin-aliases.ts
 *
 * Makes every admin endpoint available under /v1/admin/* in addition to
 * the existing /admin/* paths — zero business-logic duplication.
 *
 * Strategy: plain router.use() with NO path argument so Express never
 * touches req.url.  We inspect the URL ourselves, rewrite it, and call
 * next("router") to let the real admin handlers (with their auth middleware)
 * process the request.
 *
 * This avoids two Express 5 pitfalls:
 *   1. router.all("/v1/admin/*") — path-to-regexp v8 rejects bare wildcards.
 *   2. router.use("/v1/admin", handler) — Express strips the prefix from
 *      req.url before the handler runs, so next("router") fires with the
 *      wrong URL.
 *
 * Admin sub-routers covered:
 *   admin.ts, admin-ai-trading.ts, admin-auto-invest.ts,
 *   admin-content.ts, admin-exchange-settings.ts, admin-features.ts,
 *   admin-price-alerts.ts, admin-referrals.ts, admin-seo.ts,
 *   admin-source.ts, admin-system.ts, admin-team.ts, admin-wallet-manager.ts
 *
 * Examples:
 *   GET  /api/v1/admin/stats            → GET  /api/admin/stats
 *   GET  /api/v1/admin/coins            → GET  /api/admin/coins
 *   POST /api/v1/admin/users/5/freeze   → POST /api/admin/users/5/freeze
 *   GET  /api/v1/admin/kyc             → GET  /api/admin/kyc
 */

import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";

const router: IRouter = Router();

router.use((req: Request, _res: Response, next: NextFunction): void => {
  const url = req.url;

  // /v1/admin/* → /admin/*
  if (url.startsWith("/v1/admin")) {
    req.url = url.replace("/v1/admin", "/admin");
    next("router");
    return;
  }

  // /v1/exchange/features → /exchange/features  (admin-features.ts public route)
  if (url === "/v1/exchange/features" || url.startsWith("/v1/exchange/features?")) {
    req.url = url.replace("/v1/exchange/features", "/exchange/features");
    next("router");
    return;
  }

  // /v1/company/team, /v1/company/media → /company/team, /company/media
  if (url.startsWith("/v1/company/")) {
    req.url = url.replace("/v1/company/", "/company/");
    next("router");
    return;
  }

  next();
});

export default router;
