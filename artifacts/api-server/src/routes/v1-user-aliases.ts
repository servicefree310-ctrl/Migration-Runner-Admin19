/**
 * v1-user-aliases.ts
 *
 * Exposes every user-facing endpoint under the /v1/* namespace so that
 * third-party apps, mobile clients, and scripts can use a single versioned
 * base URL (`/api/v1/`) for all calls — public market data AND all
 * authenticated user actions.
 *
 * Strategy: plain router.use() with NO path arg → Express never modifies
 * req.url.  We inspect the URL, strip the leading "/v1", rewrite req.url,
 * and call next("router") so the real handler (with its own auth middleware)
 * fires.
 *
 * Mount order in index.ts:
 *   v1PublicRouter        — market-data (GET /v1/coins, /v1/ticker …)  ← runs first
 *   v1AdminAliasesRouter  — /v1/admin/* → /admin/*
 *   v1UserAliasesRouter   ← this file; everything else under /v1/
 *   … all original routers (auth, orders, earn, p2p …)
 *
 * Because v1PublicRouter runs before us, routes like GET /v1/trades (public
 * recent trades) are already handled and never reach this middleware.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * Route groups covered (source file → /v1/prefix)
 * ─────────────────────────────────────────────────────────────────────────
 *  auth.ts              /v1/auth/*
 *  otp.ts               /v1/otp/*
 *  orders.ts            /v1/orders, /v1/trades (user), /v1/orderbook/:sym
 *  positions.ts         /v1/positions/*
 *  earn-user.ts         /v1/earn/*
 *  inr.ts               /v1/payments/inr/*
 *  payments.ts          /v1/inr-deposits/*
 *  transfer.ts          /v1/transfers, /v1/transfer, /v1/wallets
 *  security.ts          /v1/security/*
 *  account-api-keys.ts  /v1/account/api-keys (session-auth variant)
 *  notifications.ts     /v1/notifications/*, /v1/alerts/*
 *  referrals.ts         /v1/referrals, /v1/refer/*
 *  support-user.ts      /v1/support/*
 *  ai-trading.ts        /v1/ai-trading/*, /v1/rates
 *  auto-invest.ts       /v1/auto-invest/*
 *  p2p.ts               /v1/p2p/*
 *  copy-trading.ts      /v1/copy/*
 *  convert.ts           /v1/convert/*
 *  price-alerts.ts      /v1/price-alerts/*
 *  ledger.ts            /v1/ledger/*
 *  portfolio-analytics  /v1/portfolio/*
 *  dashboard.ts         /v1/dashboard/*, /v1/watchlists/*
 *  bots.ts              /v1/bots/*
 *  push.ts              /v1/push/*
 *  creator-rewards.ts   /v1/creator-rewards/*
 *  kyc routes           /v1/kyc/*
 *  uploads              /v1/uploads/*
 */

import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";

const router: IRouter = Router();

/**
 * Returns true if `url` matches the given path prefix:
 *   exact match  : url === prefix
 *   sub-path     : url.startsWith(prefix + "/")
 *   query string : url.startsWith(prefix + "?")
 */
function matchesV1Prefix(url: string, prefix: string): boolean {
  // prefix should NOT end with "/"
  return url === prefix ||
    url.startsWith(prefix + "/") ||
    url.startsWith(prefix + "?");
}

/**
 * Ordered list of /v1/<segment> prefixes to rewrite.
 * More-specific entries (e.g. /v1/transfers) must come BEFORE shorter ones
 * that share the same start (/v1/transfer) — though matchesV1Prefix uses
 * exact-or-subpath logic so order only matters for performance here.
 */
const USER_V1_PREFIXES: string[] = [
  // ── Auth & identity ───────────────────────────────────────────────────
  "/v1/auth",
  "/v1/otp",

  // ── Trading ───────────────────────────────────────────────────────────
  "/v1/orders",
  "/v1/futures",     // futures orders, positions, leverage, margin, trades
  "/v1/positions",
  "/v1/orderbook",   // user-specific endpoint in orders.ts (GET /orderbook/:sym)
  // Note: /v1/trades (public recent trades) is handled by v1PublicRouter
  // before this middleware runs, so no conflict.

  // ── Bots & copy trading ───────────────────────────────────────────────
  "/v1/bots",
  "/v1/copy",

  // ── Earn & auto-invest ────────────────────────────────────────────────
  "/v1/earn",
  "/v1/auto-invest",

  // ── Payments & wallets ────────────────────────────────────────────────
  "/v1/payments",
  "/v1/inr-deposits",
  "/v1/transfers",   // GET /transfers  (must come before /v1/transfer)
  "/v1/transfer",    // POST /transfer
  "/v1/wallets",

  // ── Convert & P2P ─────────────────────────────────────────────────────
  "/v1/convert",
  "/v1/p2p",

  // ── AI trading ────────────────────────────────────────────────────────
  "/v1/ai-trading",
  "/v1/rates",
  // /v1/ai/chat  — POST only; public GET /v1/ai/* handled by v1PublicRouter first
  "/v1/ai",

  // ── Account management ────────────────────────────────────────────────
  "/v1/security",
  "/v1/account/api-keys",  // session-auth variant; /v1/account/* API-key routes live in v1.ts
  "/v1/kyc",

  // ── Wallet / payments / withdrawals / deposits ────────────────────────
  "/v1/banks",             // INR bank accounts (add/list/delete)
  "/v1/gateways",          // payment gateways
  "/v1/inr-withdrawals",   // INR withdrawal requests
  "/v1/inr-deposits",      // INR deposit requests (bare path)
  "/v1/crypto-withdrawals", // crypto withdrawal requests
  "/v1/crypto-deposits",   // crypto deposit tracking

  // ── Fees ──────────────────────────────────────────────────────────────
  // GET /fees/tiers + /fees/networks (public), GET /fees/my + /fees/quote (user)
  "/v1/fees",

  // ── Portfolio & analytics ─────────────────────────────────────────────
  "/v1/ledger",
  "/v1/portfolio",
  "/v1/dashboard",
  "/v1/watchlists",
  "/v1/koinx",             // KoinX tax export (trades/deposits/withdrawals)

  // ── Social / notifications / alerts ───────────────────────────────────
  "/v1/notifications",
  "/v1/alerts",
  "/v1/referrals",
  "/v1/refer",
  "/v1/price-alerts",

  // ── Trading leagues ───────────────────────────────────────────────────
  "/v1/leagues",

  // ── Advanced trading ──────────────────────────────────────────────────
  "/v1/options",           // options contracts / orders / positions
  "/v1/web3",              // DeFi swap / bridge / wallets
  "/v1/instruments",       // broker instruments / orders / positions
  "/v1/mt5",               // MT5 trading account
  "/v1/broker",            // broker account management
  "/v1/smartapi",          // SmartAPI (Angel One) integration

  // ── Support & push ────────────────────────────────────────────────────
  "/v1/support",
  "/v1/push",

  // ── Creator rewards ───────────────────────────────────────────────────
  "/v1/creator-rewards",

  // ── Uploads (KYC docs) ────────────────────────────────────────────────
  "/v1/uploads",

  // ── Public content & discovery ────────────────────────────────────────
  // content.ts: /content/site-config, /content/announcements, /content/news, …
  "/v1/content",
  // public.ts: /legal/:slug  (no auth)
  "/v1/legal",
  // public.ts: /pairs  (no auth) — /v1/spot/pairs also exists in v1-public
  "/v1/pairs",
  // public.ts: /settings, /settings/:key  (no auth)
  "/v1/settings",
  // public.ts: /earn-products  (no auth) — legacy path, /v1/earn/products in v1-public
  "/v1/earn-products",
  // public.ts: /deposit-address  (requireAuth)
  "/v1/deposit-address",
  // markets.ts: GET /prices  (no auth) — live price map; /v1/ticker/* also covers this
  "/v1/prices",
  // listings.ts: /listings/discover, /listings/trending, /listings/chains  (no auth)
  "/v1/listings",

  // ── Mobile-specific routes ────────────────────────────────────────────────
  "/v1/app",         // app version check + mobile config (GET /app/version, GET /app/config)
  "/v1/profile",     // user extended profile (GET/PATCH)
  "/v1/preferences", // user app preferences (GET/PATCH)
  "/v1/devices",     // device management (GET/POST/PATCH/DELETE)
  "/v1/onboarding",  // onboarding flow (GET/PATCH/POST)
  "/v1/mobile",      // mobile home aggregated (GET)
];

router.use((req: Request, _res: Response, next: NextFunction): void => {
  const url = req.url;

  // Fast-exit: must start with /v1/
  if (!url.startsWith("/v1/")) {
    next();
    return;
  }

  for (const prefix of USER_V1_PREFIXES) {
    if (matchesV1Prefix(url, prefix)) {
      // Strip "/v1" (3 chars) — "/v1/auth/login" → "/auth/login"
      req.url = url.slice(3);
      next("router");
      return;
    }
  }

  next();
});

export default router;
